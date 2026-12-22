import { decode, identify, mount, playerScript, savedCourse } from './course.js';

/**
 * eXeViewer - Main Application
 * Handles file loading, ZIP extraction, and content display
 */

(function() {
    'use strict';

    // Configuration defaults — override via js/config.js (window.exeViewerConfig)
    const config = Object.assign({
        // Application version (displayed in footer)
        version: '4.0.6',
        // Automatically restore and display content from IndexedDB on page load
        autoRestoreContent: true,
        // Open external links in a new window/tab (prevents navigation issues in iframes)
        openExternalLinksInNewWindow: true,
        // Validate that the ZIP contains eXeLearning content before displaying
        validateExeContent: true,
        // Available languages (ISO 639-1 codes). Each language must have a corresponding lang/XX.json file.
        availableLanguages: ['en', 'es'],
        // Default state of "Download button" checkbox in share modal
        allowDownloadByDefault: true,
        // Offer the eXeLearning teacher-layer selector when no ?exe-teacher /
        // ?teacher-mode URL parameter is present on the eXeViewer page.
        // When enabled, eXeViewer appends ?exe-teacher=1 to the embedded package
        // so its in-page selector becomes available (still OFF until toggled).
        teacherMode: false,
        // Embed mode: show only the package given by ?url=, with no eXeViewer
        // interface (no navbar, welcome screen, footer or update notice).
        // For deployments that only show content, in an <iframe> or a full window.
        embedMode: false,
        // Language of the embed mode messages (loading, errors), e.g. 'es'.
        // A ?lang= URL parameter takes precedence. Leave empty to detect it
        // automatically. Only applies in embed mode.
        embedLanguage: '',
        // Google Apps Script proxy URL for Google Drive downloads
        // Set this to your deployed GAS web app URL to enable Google Drive support
        // Example: 'https://script.google.com/macros/s/XXXX/exec'
        // Leave empty to disable (shows informative message for Drive URLs)
        gasProxyUrl: ''
    }, window.exeViewerConfig || {});

    // Application state
    const state = {
        source: null,
        viewer: null,
        generation: 0,
        position: null,
        currentPackageName: null,
        contentFromUrl: null,  // Stores the source URL when content is loaded from URL
        isRestoredContent: false,  // True if content was restored from IndexedDB
        currentErrorKey: null,  // Current error translation key (for language updates)
        currentStorageWarningKey: null,  // Current storage warning key (for language updates)
        fullscreenMode: false,  // True when ?fullscreen=1 is present in the URL
        updateBannerShown: false,  // True once the "new version" banner has been shown
        reloadingForUpdate: false  // Guards against a double reload on controllerchange
    };

    // Embed mode implies fullscreen. index.html already sets .embed-mode on
    // <html> from <head>, so the welcome screen is never painted.
    if (config.embedMode) {
        state.fullscreenMode = true;
        document.documentElement.classList.add('embed-mode');
        document.body.classList.add('fullscreen-mode');
    }

    // DOM Elements
    const elements = {
        topNavbar: null,
        packageName: null,
        btnLoadNew: null,
        btnDownload: null,
        btnShare: null,
        btnNewWindow: null,
        welcomeScreen: null,
        viewerContainer: null,
        contentFrame: null,
        dropZone: null,
        fileInput: null,
        urlInput: null,
        btnLoadUrl: null,
        loadingIndicator: null,
        loadingText: null,
        errorAlert: null,
        errorMessage: null,
        storageWarningBanner: null,
        storageWarningMessage: null,
        storageWarningDismiss: null,
        // Share modal elements
        shareModal: null,
        shareUrlInput: null,
        btnCopyShareUrl: null,
        copySuccess: null,
        linkUpdated: null,
        navbarCheck: null,
        navbarOptions: null,
        allowDownloadCheck: null,
        allowTeacherCheck: null,
        presentationCheck: null,
        // Footer element
        footerInfo: null,
        // URL label element
        urlLabel: null,
        // URL help icon element
        urlHelpIcon: null,
        // Exit modal elements
        exitModal: null,
        btnConfirmExit: null
    };

    /**
     * Get the base path for relative URLs
     */
    function getBasePath() {
        const path = window.location.pathname;
        return path.substring(0, path.lastIndexOf('/') + 1);
    }

    /**
     * Whether the embedded package should offer the eXeLearning teacher-layer selector.
     * Honors the ?exe-teacher / ?teacher-mode / ?exe-teacher-toggler parameter on the
     * eXeViewer page (1/true/yes = on, 0/false/no = off); falls back to config.teacherMode
     * when no such parameter is present.
     * @returns {boolean}
     */
    function isTeacherModeEnabled() {
        const params = new URLSearchParams(window.location.search);
        for (const key of ['exe-teacher', 'teacher-mode', 'exe-teacher-toggler']) {
            if (params.has(key)) {
                const value = (params.get(key) || '').toLowerCase();
                return value === '' || value === '1' || value === 'true' || value === 'yes';
            }
        }
        return !!config.teacherMode;
    }

    /**
     * The ?exe-presentation value of the eXeViewer page, or null when it is absent.
     * @returns {string|null}
     */
    function getPresentationParam() {
        return new URLSearchParams(window.location.search).get('exe-presentation');
    }

    /**
     * Whether the eXeViewer page asks for eXeLearning's presentation mode
     * (?exe-presentation=1|true|yes, the values eXeLearning accepts).
     * @returns {boolean}
     */
    function isPresentationModeRequested() {
        return ['1', 'true', 'yes'].includes(getPresentationParam());
    }

    /**
     * Language forced in embed mode: the ?lang= parameter (e.g. `es` or `es-ES`,
     * so a page can pass its own language), else config.embedLanguage
     * @returns {string} A language code, or '' to detect it automatically
     */
    function getEmbedLanguage() {
        // Accept a region (es-ES) and any case (ES), as in a page's own lang
        const normalize = (value) => (value || '').split('-')[0].toLowerCase();
        const param = normalize(new URLSearchParams(window.location.search).get('lang'));
        if (param && config.availableLanguages.includes(param)) {
            return param;
        }
        if (param) {
            console.warn(`[App] ?lang=${param} not available, ignoring it`);
        }
        return normalize(config.embedLanguage);
    }

    /**
     * Format bytes to human readable string
     * @param {number} bytes - Number of bytes
     * @returns {string} Formatted string (e.g., "1.5 MB")
     */
    function formatBytes(bytes) {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
    }

    /**
     * Initialize DOM element references
     */
    function initElements() {
        elements.topNavbar = document.getElementById('topNavbar');
        elements.packageName = document.getElementById('packageName');
        elements.btnLoadNew = document.getElementById('btnLoadNew');
        elements.btnDownload = document.getElementById('btnDownload');
        elements.btnShare = document.getElementById('btnShare');
        elements.btnNewWindow = document.getElementById('btnNewWindow');
        elements.welcomeScreen = document.getElementById('welcomeScreen');
        elements.viewerContainer = document.getElementById('viewerContainer');
        elements.contentFrame = document.getElementById('contentFrame');
        elements.dropZone = document.getElementById('dropZone');
        elements.fileInput = document.getElementById('fileInput');
        elements.urlInput = document.getElementById('urlInput');
        elements.btnLoadUrl = document.getElementById('btnLoadUrl');
        elements.loadingIndicator = document.getElementById('loadingIndicator');
        elements.loadingText = document.getElementById('loadingText');
        elements.errorAlert = document.getElementById('errorAlert');
        elements.errorMessage = document.getElementById('errorMessage');
        elements.storageWarningBanner = document.getElementById('storageWarningBanner');
        elements.storageWarningMessage = document.getElementById('storageWarningMessage');
        elements.storageWarningDismiss = document.getElementById('storageWarningDismiss');
        // Share modal elements
        elements.shareModal = document.getElementById('shareModal');
        elements.shareUrlInput = document.getElementById('shareUrlInput');
        elements.btnCopyShareUrl = document.getElementById('btnCopyShareUrl');
        elements.copySuccess = document.getElementById('copySuccess');
        elements.linkUpdated = document.getElementById('linkUpdated');
        elements.navbarCheck = document.getElementById('navbarCheck');
        elements.navbarOptions = document.getElementById('navbarOptions');
        elements.allowDownloadCheck = document.getElementById('allowDownloadCheck');
        elements.allowTeacherCheck = document.getElementById('allowTeacherCheck');
        elements.presentationCheck = document.getElementById('presentationCheck');
        // Footer element
        elements.footerInfo = document.getElementById('footerInfo');
        // URL label element
        elements.urlLabel = document.getElementById('urlLabel');
        // URL help icon element
        elements.urlHelpIcon = document.getElementById('urlHelpIcon');
        // Exit modal elements
        elements.exitModal = document.getElementById('exitModal');
        elements.btnConfirmExit = document.getElementById('btnConfirmExit');
    }

    /**
     * Update the footer with dynamic links
     * Replaces "eXeViewer %s" and "eXeLearning" with links
     */
    function updateFooter() {
        if (!elements.footerInfo) return;

        // Get the translated text
        let text = i18n.t('welcome.supportedFormats');

        // Replace "eXeViewer %s" with a link including version
        text = text.replace(
            /eXeViewer %s/g,
            `<a href="https://github.com/exelearning/exeviewer/" target="_blank" rel="noopener">eXeViewer v${config.version}</a>`
        );

        // Replace "eXeLearning" with a link
        text = text.replace(
            /eXeLearning/g,
            '<a href="https://exelearning.net/" target="_blank" rel="noopener">eXeLearning</a>'
        );

        // Build the footer HTML
        const footerHtml = `<i class="bi bi-info-circle me-1"></i>${text}`;

        elements.footerInfo.innerHTML = footerHtml;
    }

    /**
     * Update the URL label text based on whether GAS proxy is configured
     * Shows different text depending on Google Drive support availability
     */
    function updateUrlLabel() {
        if (!elements.urlLabel) return;

        elements.urlLabel.textContent = i18n.t('welcome.loadFromUrl');

        // Update tooltip on help icon
        if (elements.urlHelpIcon) {
            const tooltipKey = 'welcome.loadFromUrlTooltipWithDrive';
            elements.urlHelpIcon.setAttribute('title', i18n.t(tooltipKey));
            // Refresh Bootstrap tooltip if already initialized
            const tooltipInstance = bootstrap.Tooltip.getInstance(elements.urlHelpIcon);
            if (tooltipInstance) {
                tooltipInstance.setContent({ '.tooltip-inner': i18n.t(tooltipKey) });
            }
        }
    }

    /**
     * Update the package name when language changes (for restored content)
     */
    function updateRestoredContentName() {
        if (state.isRestoredContent && !state.source?.file && elements.packageName) {
            state.currentPackageName = i18n.t('navbar.restoredContent');
            elements.packageName.textContent = state.currentPackageName;
            elements.packageName.title = state.currentPackageName;
            // Show package name visually only for restored content
            elements.packageName.classList.remove('visually-hidden');
        }
    }

    /**
     * Whether the page is controlled by this installation's own Service Worker,
     * not by one registered by another installation with a broader scope on the
     * same origin (e.g. `/` when this one is `/exeviewer/`)
     * @returns {boolean}
     */
    function isControlledByOwnWorker() {
        const controller = navigator.serviceWorker.controller;
        return !!controller &&
            controller.scriptURL === new URL(getBasePath() + 'sw.js', window.location.href).href;
    }

    /**
     * Show the "new version available" banner and wire it to the waiting worker
     * @param {ServiceWorker} waitingWorker - The worker sitting in 'waiting'
     */
    function showUpdateBanner(waitingWorker) {
        // Embed mode never interrupts the content: the waiting worker is
        // applied on a later load instead (see applyWaitingWorker)
        if (config.embedMode) {
            return;
        }
        const banner = document.getElementById('updateBanner');
        if (!banner || state.updateBannerShown) {
            return;
        }
        state.updateBannerShown = true;

        const reloadBtn = document.getElementById('updateReloadBtn');
        const dismissBtn = document.getElementById('updateDismissBtn');

        if (reloadBtn) {
            reloadBtn.addEventListener('click', () => {
                // Show progress: the update takes a moment and the button would
                // otherwise look like it did nothing.
                reloadBtn.disabled = true;
                reloadBtn.textContent = i18n.t('update.applying');
                reloadBtn.setAttribute('data-i18n', 'update.applying');

                // Reload once the new worker has taken control
                navigator.serviceWorker.addEventListener('controllerchange', () => {
                    if (state.reloadingForUpdate) {
                        return;
                    }
                    state.reloadingForUpdate = true;
                    window.location.reload();
                });
                waitingWorker.postMessage({ type: 'SKIP_WAITING' });

                // If the worker never takes control, reload anyway rather than
                // leaving the user staring at a spinner-less "Updating…".
                setTimeout(() => {
                    if (!state.reloadingForUpdate) {
                        state.reloadingForUpdate = true;
                        window.location.reload();
                    }
                }, 5000);
            });
        }

        if (dismissBtn) {
            dismissBtn.addEventListener('click', () => banner.classList.add('d-none'));
        }

        banner.classList.remove('d-none');
        console.log('[App] New Service Worker version is waiting');
    }

    /**
     * Activate a worker left in 'waiting' by a previous visit, then reload so
     * this load already runs the new app shell. Used in embed mode, which has no
     * update notice, before any content is shown. The worker only activates when
     * no other page of this installation is open, so it never takes over a page
     * whose JS is still running; otherwise it keeps waiting.
     * @param {ServiceWorkerRegistration} registration
     * @returns {Promise<void>} Never settles when the page is reloading
     */
    function applyWaitingWorker(registration) {
        const waitingWorker = registration && registration.waiting;
        if (!waitingWorker) {
            return Promise.resolve();
        }
        console.log('[App] Applying waiting Service Worker before loading content');
        return new Promise((resolve) => {
            const channel = new MessageChannel();
            const reload = () => {
                clearTimeout(timeoutId);
                if (state.reloadingForUpdate) {
                    return;
                }
                state.reloadingForUpdate = true;
                console.log('[App] New Service Worker applied, reloading');
                window.location.reload();
            };
            const onControllerChange = reload;
            const keepWaiting = () => {
                clearTimeout(timeoutId);
                navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
                resolve();
            };
            // Never block the content on an unanswered request
            let timeoutId = setTimeout(keepWaiting, 5000);
            channel.port1.onmessage = (event) => {
                if (!(event.data && event.data.applied)) {
                    console.log('[App] Other pages are open, leaving the update waiting');
                    keepWaiting();
                    return;
                }
                // The worker is switching: never go on to load content under the
                // old one. Nothing is shown yet, so reloading anyway is safe.
                clearTimeout(timeoutId);
                timeoutId = setTimeout(reload, 5000);
            };
            navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
            waitingWorker.postMessage({ type: 'SKIP_WAITING_IF_ALONE' }, [channel.port2]);
        });
    }

    /**
     * Watch a registration for an updated worker and surface it to the user.
     * The new worker is left in 'waiting' so it never takes over mid-session.
     * @param {ServiceWorkerRegistration} registration
     */
    function watchForUpdates(registration) {
        if (!registration || registration.__exeUpdateWatched) {
            return;
        }
        registration.__exeUpdateWatched = true;

        // A worker may already be waiting from a previous page load
        if (registration.waiting && isControlledByOwnWorker()) {
            showUpdateBanner(registration.waiting);
        }

        registration.addEventListener('updatefound', () => {
            const newWorker = registration.installing;
            if (!newWorker) {
                return;
            }

            newWorker.addEventListener('statechange', () => {
                // 'installed' with an existing controller means this is an
                // update, not the very first install.
                if (newWorker.state === 'installed' && isControlledByOwnWorker()) {
                    showUpdateBanner(newWorker);
                }
            });
        });
    }

    // A worker is only needed to install and update the offline shell.
    async function registerServiceWorker() {
        if (!('serviceWorker' in navigator)) return;
        const registration = await navigator.serviceWorker.register(getBasePath() + 'sw.js', {
            scope: getBasePath()
        });
        watchForUpdates(registration);
        if (config.embedMode) await applyWaitingWorker(registration);
    }

    /**
     * Convert special URLs (Google Drive, ownCloud/Nextcloud, Dropbox) to direct download links
     * @param {string} url - The original URL
     * @returns {string} The converted URL for direct download
     */
    function convertToDirectDownloadUrl(url) {
        try {
            const urlObj = new URL(url);

            // Google Drive: convert /view to direct download
            // Format: https://drive.google.com/file/d/FILE_ID/view?usp=sharing
            // Convert to: https://drive.usercontent.google.com/download?id=FILE_ID&export=download&confirm=t
            // Note: drive.usercontent.google.com is Google's dedicated download domain
            // The confirm=t parameter bypasses the virus scan warning for large files
            if (urlObj.hostname === 'drive.google.com') {
                const match = url.match(/\/file\/d\/([^/]+)/);
                if (match && match[1]) {
                    const fileId = match[1];
                    return `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`;
                }
            }

            // Nextcloud public share links
            // Format: https://cloud.example.org/s/SHARE_TOKEN
            // Convert to: https://cloud.example.org/s/SHARE_TOKEN/download
            if (urlObj.pathname.match(/^\/s\/[^/]+\/?$/)) {
                const cleanPath = urlObj.pathname.replace(/\/$/, '');
                return `${urlObj.origin}${cleanPath}/download`;
            }

            // Dropbox shared links
            // Format: https://www.dropbox.com/s/HASH/filename.zip?dl=0
            //     or: https://www.dropbox.com/scl/fi/HASH/filename.zip?rlkey=xxx&st=xxx&dl=0
            // Convert to: same URL with dl=1 to force a direct download. dl=1 is
            // the only parameter Dropbox honors to 302 a share link to the
            // *.dropboxusercontent.com CDN; download=1 / dl=0 return the HTML
            // preview page instead of the file (verified live through the proxy).
            if (urlObj.hostname === 'www.dropbox.com' || urlObj.hostname === 'dropbox.com') {
                urlObj.searchParams.delete('download');
                urlObj.searchParams.set('dl', '1');
                return urlObj.toString();
            }

            // GitHub blob viewer: convert to raw content URL
            // Format: https://github.com/{user}/{repo}/blob/{ref}/{path}
            // Convert to: https://raw.githubusercontent.com/{user}/{repo}/{ref}/{path}
            if (urlObj.hostname === 'github.com') {
                const match = urlObj.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/(.+)$/);
                if (match) {
                    return `https://raw.githubusercontent.com/${match[1]}/${match[2]}/${match[3]}`;
                }
            }

            // Return original URL if no conversion needed
            return url;
        } catch (e) {
            return url;
        }
    }

    /**
     * Check if a URL is a Google Drive URL
     * @param {string} url - The URL to check
     * @returns {boolean} True if it's a Google Drive URL
     */
    function isGoogleDriveUrl(url) {
        return url.includes('drive.google.com') || url.includes('drive.usercontent.google.com');
    }

    /**
     * Download a file from Google Drive using a GAS proxy
     * @param {string} url - The Google Drive URL
     * @returns {Promise<Blob>} The downloaded file as a Blob
     */
    async function fetchViaGasProxy(url) {
        const endpoint = config.gasProxyUrl + '?url=' + encodeURIComponent(url) + '&bundle=1';

        const response = await fetch(endpoint);
        if (!response.ok) {
            throw new Error('errors.gasProxyFailed');
        }

        const data = await response.json();
        if (data.error) {
            console.warn('[App] GAS proxy error:', data.error);
            throw new Error('errors.gasProxyFailed');
        }

        // Convert base64 to Blob
        const binaryString = atob(data.base64);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }

        return new Blob([bytes], { type: 'application/zip' });
    }

    /**
     * Extract filename from URL or Content-Disposition header
     * @param {string} url - The URL
     * @param {Response} response - The fetch response (optional)
     * @returns {string} The filename
     */
    function extractFilename(url, response = null) {
        // Try Content-Disposition header first
        if (response) {
            const contentDisposition = response.headers.get('Content-Disposition');
            if (contentDisposition) {
                const match = contentDisposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
                if (match && match[1]) {
                    return match[1].replace(/['"]/g, '');
                }
            }
        }

        // Extract from URL path
        try {
            const urlObj = new URL(url);
            const pathname = urlObj.pathname;
            const filename = pathname.split('/').pop();
            if (filename && (filename.endsWith('.zip') || filename.endsWith('.elpx'))) {
                return decodeURIComponent(filename);
            }
        } catch (e) {
            // Ignore URL parsing errors
        }

        // Default filename
        return 'content.zip';
    }

    /**
     * CORS proxies - used as fallback when direct fetch fails
     * Each proxy has a different URL format
     */
    const GITHUB_HOSTNAMES = new Set([
        'github.com',
        'raw.githubusercontent.com',
        'gist.githubusercontent.com',
        'objects.githubusercontent.com',
        'codeload.github.com',
        'releases.githubusercontent.com',
        'media.githubusercontent.com'
    ]);

    function isGithubUrl(url) {
        try {
            return GITHUB_HOSTNAMES.has(new URL(url).hostname);
        } catch {
            return false;
        }
    }

    /**
     * Check if a URL is a Nextcloud/ownCloud public share link.
     * These live on arbitrary self-hosted domains, so they are matched by their
     * well-known share path shape (/s/{token}[/download], including the
     * /index.php/s/... variant) rather than by hostname.
     * @param {string} url - The URL to check
     * @returns {boolean} True if it looks like a Nextcloud/ownCloud share link
     */
    function isNextcloudShareUrl(url) {
        try {
            return /^(?:\/index\.php)?\/s\/[^/]+(?:\/download)?\/?$/.test(new URL(url).pathname);
        } catch {
            return false;
        }
    }

    function isDropboxUrl(url) {
        try {
            const hostname = new URL(url).hostname.toLowerCase();
            return hostname === 'www.dropbox.com' || hostname === 'dropbox.com';
        } catch {
            return false;
        }
    }

    /**
     * CORS proxies - used as fallback when direct fetch fails
     * Each proxy has a different URL format. A proxy may declare a `supports`
     * predicate to restrict which URLs it is tried for (github-proxy only
     * handles the resources it allowlists server-side).
     */
    const CORS_PROXIES = [
        {
            url: 'https://github-proxy.exelearning.dev/?url=',
            encode: true,
            supports: (u) => isGithubUrl(u) || isNextcloudShareUrl(u) || isDropboxUrl(u)
        },
        { url: 'https://corsproxy.io/?', encode: true },
        { url: 'https://api.allorigins.win/raw?url=', encode: true },
        { url: 'https://cors.eu.org/', encode: false }
    ];

    /**
     * Fetch with CORS proxy fallback
     * @param {string} url - The URL to fetch
     * @param {boolean} useProxy - Whether to use a CORS proxy
     * @returns {Promise<Response>} The fetch response
     */
    async function fetchWithCorsProxy(url, useProxy = false) {
        if (!useProxy) {
            return fetch(url, {
                method: 'GET',
                mode: 'cors',
                credentials: 'omit'
            });
        }

        // Try each proxy until one works
        let lastError;
        for (const proxy of CORS_PROXIES) {
            if (proxy.supports && !proxy.supports(url)) continue;

            const proxyUrl = proxy.encode
                ? proxy.url + encodeURIComponent(url)
                : proxy.url + url;

            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 8000);

            try {
                console.log(`[App] Trying proxy: ${proxy.url}`);
                const response = await fetch(proxyUrl, {
                    method: 'GET',
                    mode: 'cors',
                    credentials: 'omit',
                    signal: controller.signal
                });
                clearTimeout(timer);

                if (response.ok) {
                    console.log(`[App] Proxy ${proxy.url} succeeded`);
                    return response;
                }
            } catch (err) {
                clearTimeout(timer);
                console.warn(`[App] Proxy ${proxy.url} failed:`, err.message);
                lastError = err;
            }
        }

        // All proxies failed
        throw lastError || new Error('All CORS proxies failed');
    }

    /**
     * Download file from URL and process it
     * @param {string} url - The URL to download from
     */
    async function downloadFromUrl(url) {
        const generation = ++state.generation;
        // Validate URL
        if (!url || !url.trim()) {
            showError('errors.invalidUrl');
            return;
        }

        try {
            new URL(url);
        } catch (e) {
            showError('errors.invalidUrl');
            return;
        }

        try {
            hideError();
            showLoading(i18n.t('loading.downloadingFile'));

            // Convert special URLs to direct download links
            const downloadUrl = convertToDirectDownloadUrl(url.trim());
            console.log('[App] Downloading from:', downloadUrl);

            // Check if this is a Google Drive URL
            const isGoogleDrive = isGoogleDriveUrl(url);

            let blob;
            let filename;
            let usedProxy = false;

            if (isGoogleDrive) {
                // Try github-proxy first (also supports Drive content)
                let githubProxySucceeded = false;
                try {
                    console.log('[App] Trying github-proxy for Google Drive URL');
                    updateLoadingText(i18n.t('loading.downloadingViaProxy'));
                    const proxyUrl = 'https://github-proxy.exelearning.dev/?url=' + encodeURIComponent(downloadUrl);
                    const controller = new AbortController();
                    const timer = setTimeout(() => controller.abort(), 8000);
                    const response = await fetch(proxyUrl, { method: 'GET', mode: 'cors', credentials: 'omit', signal: controller.signal });
                    clearTimeout(timer);
                    if (response.ok) {
                        const contentLength = response.headers.get('Content-Length');
                        const totalBytes = contentLength ? parseInt(contentLength, 10) : 0;

                        if (response.body) {
                            const reader = response.body.getReader();
                            const chunks = [];
                            let receivedBytes = 0;

                            while (true) {
                                const { done, value } = await reader.read();
                                if (done) break;

                                chunks.push(value);
                                receivedBytes += value.length;

                                const size = formatBytes(receivedBytes);
                                if (totalBytes > 0) {
                                    const percent = Math.round((receivedBytes / totalBytes) * 100);
                                    updateLoadingText(`${i18n.t('loading.downloading')} ${percent}% (${size})`);
                                } else {
                                    updateLoadingText(`${i18n.t('loading.downloading')} ${size}`);
                                }
                            }

                            blob = new Blob(chunks);
                        } else {
                            blob = await response.blob();
                        }

                        filename = extractFilename(url);
                        usedProxy = true;
                        githubProxySucceeded = true;
                    }
                } catch (err) {
                    console.warn('[App] github-proxy failed for Drive:', err.message);
                }

                if (!githubProxySucceeded) {
                    if (config.gasProxyUrl) {
                        console.log('[App] Falling back to GAS proxy for Google Drive URL');
                        blob = await fetchViaGasProxy(url.trim());
                        filename = extractFilename(url);
                        usedProxy = true;
                    } else {
                        throw new Error('GOOGLE_DRIVE_BLOCKED');
                    }
                }
            } else {
                // Non-Drive URL: try direct fetch, then fallback to CORS proxy
                let response;

                try {
                    response = await fetchWithCorsProxy(downloadUrl, false);
                    if (!response.ok) {
                        throw new Error('Direct fetch failed');
                    }
                } catch (directError) {
                    console.log('[App] Direct fetch failed, trying CORS proxy...');
                    usedProxy = true;
                    response = await fetchWithCorsProxy(downloadUrl, true);
                }

                if (!response.ok) {
                    if (response.status === 401 || response.status === 403) {
                        throw new Error('errors.urlAccessDenied');
                    } else if (response.status === 404) {
                        throw new Error('errors.urlNotFound');
                    } else {
                        throw new Error('errors.downloadFailed');
                    }
                }

                // Check content type
                const contentType = response.headers.get('Content-Type') || '';
                const isValidType = contentType.includes('application/zip') ||
                                   contentType.includes('application/x-zip') ||
                                   contentType.includes('application/octet-stream') ||
                                   contentType.includes('application/x-compressed');

                // Get filename from original URL (not proxy URL)
                filename = extractFilename(downloadUrl, response);

                // Validate file extension or content type
                const lowerFilename = filename.toLowerCase();
                if (!lowerFilename.endsWith('.zip') && !lowerFilename.endsWith('.elpx') && !isValidType) {
                    throw new Error('errors.invalidFileType');
                }

                // Get content length for progress tracking
                const contentLength = response.headers.get('Content-Length');
                const totalBytes = contentLength ? parseInt(contentLength, 10) : 0;

                if (response.body) {
                    // Stream download with progress
                    const reader = response.body.getReader();
                    const chunks = [];
                    let receivedBytes = 0;

                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) break;

                        chunks.push(value);
                        receivedBytes += value.length;

                        // Update progress
                        const size = formatBytes(receivedBytes);
                        if (totalBytes > 0) {
                            const percent = Math.round((receivedBytes / totalBytes) * 100);
                            updateLoadingText(`${i18n.t('loading.downloading')} ${percent}% (${size})`);
                        } else {
                            updateLoadingText(`${i18n.t('loading.downloading')} ${size}`);
                        }
                    }

                    // Combine chunks into blob
                    blob = new Blob(chunks);
                } else {
                    // Fallback: streaming not available
                    blob = await response.blob();
                }
            }

            if (blob.size === 0) {
                throw new Error('errors.emptyZip');
            }

            // Create a File object from the blob
            const file = new File([blob], filename, {
                type: 'application/zip'
            });

            console.log(`[App] Downloaded ${filename} (${blob.size} bytes)${usedProxy ? ' via proxy' : ''}`);

            if (generation === state.generation) await openCourse({ file, url: url.trim() });

        } catch (error) {
            if (generation !== state.generation) return;
            console.error('[App] Error downloading from URL:', error);

            if (error.message === 'GOOGLE_DRIVE_BLOCKED') {
                // Google Drive blocks CORS and public proxies, suggest manual download
                showError('errors.googleDriveBlocked');
            } else if (error.name === 'TypeError' && error.message.includes('fetch')) {
                // Handle network errors
                showError('errors.networkError');
            } else {
                showErrorFor(error, 'errors.downloadFailed');
            }
            hideLoading();
        }
    }

    function track(position, replace = false) {
        state.position = position;
        const value = { generation: state.generation, position, courseId: state.source.id };
        if (replace) history.replaceState(value, '');
        else history.pushState(value, '');
    }

    async function openCourse(source, initial, restored = false) {
        const replay = state.source === source;
        const generation = replay ? state.generation : ++state.generation;
        const { file, legacy, url } = source;
        try {
            hideError();
            showLoading(i18n.t('loading.loadingContent'));
            const [entries, child] = await Promise.all([
                file ? decode(file) : new Map(Object.entries(legacy)),
                playerScript()
            ]);
            if (generation !== state.generation) return;
            const input = identify(entries, config.validateExeContent);
            const params = new URLSearchParams(location.search);
            const search = new URLSearchParams();
            for (const key of ['q', 'nav', 'exe-presentation']) {
                if (params.has(key)) search.set(key, params.get(key));
            }
            const position = initial || { path: input.indexEntry, search: search.toString() };
            state.viewer?.close();
            state.viewer = mount(elements.contentFrame, { ...input, bytes: file, filename: file?.name }, {
                initial: position, child, teacher: isTeacherModeEnabled(),
                retryLabel: i18n.t('errors.retryPage'),
                openExternal: config.openExternalLinksInNewWindow,
                onNavigate: next => {
                    if (state.viewer.navigate(next)) track(next);
                },
                onMissing: () => showStorageWarning('errors.resourceMissing')
            });
            // The archive can be replaced by another file with identical name, size and date.
            source.id ??= crypto.getRandomValues(new Uint32Array(4)).join('-');
            state.source = source;
            state.contentFromUrl = url || null;
            state.isRestoredContent = restored;
            state.currentPackageName = file?.name || i18n.t('navbar.restoredContent');
            if (!replay && !config.embedMode) history.replaceState({ welcome: true }, '');
            track(position, replay || config.embedMode);
            showViewer();
            if (!restored && !config.embedMode && !initial) {
                navigator.storage?.persist?.().catch(() => {});
                try {
                    await savedCourse(getBasePath(), { file, id: source.id });
                } catch (error) {
                    if (generation !== state.generation) return;
                    showStorageWarning(error.name === 'QuotaExceededError'
                        ? 'errors.storageQuotaExceeded' : 'errors.storageError');
                }
            }
        } catch (error) {
            if (generation !== state.generation) return;
            showErrorFor(error, 'errors.processingFailed');
        }
    }

    /**
     * Show the content viewer
     */
    function showViewer() {
        // Update UI
        elements.welcomeScreen.classList.add('d-none');
        elements.viewerContainer.classList.remove('d-none');

        if (state.fullscreenMode) {
            // Keep navbar hidden; viewer fills full viewport via CSS
            elements.topNavbar.classList.add('d-none');
        } else {
            elements.topNavbar.classList.remove('d-none');

            // Update package name in navbar
            if (state.currentPackageName) {
                elements.packageName.textContent = state.currentPackageName;
                elements.packageName.title = state.currentPackageName;
                // Show package name visually only for restored content
                if (state.isRestoredContent) {
                    elements.packageName.classList.remove('visually-hidden');
                }
            }

            // Update share and download button visibility
            updateShareButtonVisibility();
            updateDownloadButtonVisibility();

            // Show open in new window and exit buttons
            elements.btnNewWindow.classList.remove('d-none');
            elements.btnLoadNew.classList.remove('d-none');
        }

        hideLoading();
    }

    function closeViewer() {
        state.viewer?.close();
        state.viewer = null;
        state.position = null;
        // Reset UI
        elements.viewerContainer.classList.add('d-none');
        elements.topNavbar.classList.add('d-none');
        elements.btnDownload.classList.add('d-none');
        elements.btnShare.classList.add('d-none');
        elements.btnNewWindow.classList.add('d-none');
        elements.btnLoadNew.classList.add('d-none');
        elements.packageName.classList.add('visually-hidden');
        elements.welcomeScreen.classList.remove('d-none');

        // Clear file input and URL input
        elements.fileInput.value = '';
        elements.urlInput.value = '';

        // Hide any messages
        hideLoading();
        hideError();
        hideStorageWarning();
    }

    /**
     * Show loading indicator
     * @param {string} text - Loading text to display
     */
    function showLoading(text) {
        text = text || i18n.t('loading.processing');
        elements.loadingIndicator.classList.remove('d-none');
        elements.loadingText.textContent = text;
        // Add loading state to input areas
        elements.dropZone.classList.add('loading-state');
        document.querySelector('.url-section')?.classList.add('loading-state');
    }

    /**
     * Update loading text
     * @param {string} text - New loading text
     */
    function updateLoadingText(text) {
        elements.loadingText.textContent = text;
    }

    /**
     * Hide loading indicator
     */
    function hideLoading() {
        elements.loadingIndicator.classList.add('d-none');
        // Remove loading state from input areas
        elements.dropZone.classList.remove('loading-state');
        document.querySelector('.url-section')?.classList.remove('loading-state');
    }

    /**
     * Show error message
     * @param {string} key - Error translation key (e.g., 'errors.invalidFile')
     */
    function showError(key) {
        // Embed mode has no interface to act on detailed load errors (or hints
        // such as "drag it here"): show a plain message, except for the ones
        // addressed to whoever set up the deployment or the link.
        if (config.embedMode && key !== 'errors.embedNoUrl') {
            key = 'errors.contentLoadFailed';
        }
        elements.errorMessage.textContent = i18n.t(key);
        state.currentErrorKey = key;  // Save for language updates
        elements.errorAlert.classList.remove('d-none');
        // An error ends whatever was loading
        hideLoading();
    }

    /**
     * Show the error for a caught exception. Our own errors carry a translation
     * key as their message (new Error('errors.x')); anything else (browser,
     * library or proxy messages) is technical and untranslated, so it is only
     * logged and the fallback key is shown instead.
     * @param {Error} error - The caught error
     * @param {string} fallbackKey - Translation key shown for foreign errors
     */
    function showErrorFor(error, fallbackKey) {
        const key = error && error.message;
        showError(key && i18n.has(key) ? key : fallbackKey);
    }

    /**
     * Show a non-fatal storage warning banner (visible during viewer mode)
     */
    function showStorageWarning(key) {
        state.currentStorageWarningKey = key;
        elements.storageWarningMessage.textContent = i18n.t(key);
        elements.storageWarningBanner.classList.remove('d-none');
    }

    /**
     * Hide the storage warning banner
     */
    function hideStorageWarning() {
        elements.storageWarningBanner.classList.add('d-none');
        state.currentStorageWarningKey = null;
    }

    /**
     * Update storage warning message when language changes
     */
    function updateStorageWarningMessage() {
        if (state.currentStorageWarningKey && !elements.storageWarningBanner.classList.contains('d-none')) {
            elements.storageWarningMessage.textContent = i18n.t(state.currentStorageWarningKey);
        }
    }

    /**
     * Hide error message
     */
    function hideError() {
        elements.errorAlert.classList.add('d-none');
        state.currentErrorKey = null;
    }

    /**
     * Update error message when language changes
     */
    function updateErrorMessage() {
        if (state.currentErrorKey && !elements.errorAlert.classList.contains('d-none')) {
            elements.errorMessage.textContent = i18n.t(state.currentErrorKey);
        }
    }

    /**
     * Set up language selector event listeners
     */
    function setupLanguageSelector() {
        // Handle language selection from dropdowns (using event delegation since items are generated dynamically)
        document.addEventListener('click', async (e) => {
            const langItem = e.target.closest('[data-lang]');
            if (langItem) {
                e.preventDefault();
                const lang = langItem.getAttribute('data-lang');
                if (lang) {
                    await i18n.setLanguage(lang);
                }
            }
        });
    }

    /**
     * Set up event listeners
     */
    function setupEventListeners() {
        // Storage warning dismiss
        elements.storageWarningDismiss.addEventListener('click', hideStorageWarning);

        // File input change
        elements.fileInput.addEventListener('change', (event) => {
            const file = event.target.files[0];
            if (file) {
                openCourse({ file });
                event.target.value = '';
            }
        });

        // Drag and drop events
        elements.dropZone.addEventListener('dragover', (event) => {
            event.preventDefault();
            event.stopPropagation();
            elements.dropZone.classList.add('drag-over');
        });

        elements.dropZone.addEventListener('dragleave', (event) => {
            event.preventDefault();
            event.stopPropagation();
            elements.dropZone.classList.remove('drag-over');
        });

        elements.dropZone.addEventListener('drop', (event) => {
            event.preventDefault();
            event.stopPropagation();
            elements.dropZone.classList.remove('drag-over');

            const files = event.dataTransfer.files;
            if (files.length > 0) {
                openCourse({ file: files[0] });
            }
        });

        // Drop zone keyboard activation (Enter/Space)
        elements.dropZone.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                elements.fileInput.click();
            }
        });

        // Prevent default drag behavior on document
        document.addEventListener('dragover', (event) => {
            event.preventDefault();
        });

        document.addEventListener('drop', (event) => {
            event.preventDefault();
        });

        // Load new file button - show confirmation modal
        elements.btnLoadNew.addEventListener('click', () => {
            const modal = new bootstrap.Modal(elements.exitModal);
            modal.show();
        });

        // Confirm exit button in modal
        elements.btnConfirmExit.addEventListener('click', () => {
            const modal = bootstrap.Modal.getInstance(elements.exitModal);
            modal.hide();
            resetApplication();
        });

        // Handle Enter key in exit modal (like native confirm)
        elements.exitModal.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                elements.btnConfirmExit.click();
            }
        });

        // URL input - load button click
        elements.btnLoadUrl.addEventListener('click', () => {
            downloadFromUrl(elements.urlInput.value);
        });

        // URL input - Enter key
        elements.urlInput.addEventListener('keypress', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                downloadFromUrl(elements.urlInput.value);
            }
        });

        // Download button - download original file
        elements.btnDownload.addEventListener('click', () => {
            downloadOriginalFile();
        });

        // Share button - open modal
        elements.btnShare.addEventListener('click', () => {
            openShareModal();
        });

        // Copy share URL button
        elements.btnCopyShareUrl.addEventListener('click', () => {
            copyShareUrl();
        });

        // New window button - open content in new window
        elements.btnNewWindow.addEventListener('click', () => {
            openInNewWindow();
        });

        // Initialize tooltips for navbar buttons
        if (elements.btnDownload) {
            new bootstrap.Tooltip(elements.btnDownload);
        }
        if (elements.btnShare) {
            new bootstrap.Tooltip(elements.btnShare);
        }
        if (elements.btnNewWindow) {
            new bootstrap.Tooltip(elements.btnNewWindow);
        }
        if (elements.btnLoadNew) {
            new bootstrap.Tooltip(elements.btnLoadNew);
        }
        if (elements.urlHelpIcon) {
            new bootstrap.Tooltip(elements.urlHelpIcon);
        }

        // Setup language selector
        setupLanguageSelector();

        // Setup iframe history tracking for browser back/forward navigation
        setupIframeHistoryTracking();

        // Setup offline/online status indicator (no eXeViewer interface in embed mode)
        if (!config.embedMode) {
            setupOfflineIndicator();
        }
    }

    /**
     * Setup offline/online status indicator
     */
    function setupOfflineIndicator() {
        const indicator = document.getElementById('offlineIndicator');
        if (!indicator) return;

        function updateStatus() {
            indicator.classList.toggle('d-none', navigator.onLine);
        }

        window.addEventListener('online', updateStatus);
        window.addEventListener('offline', updateStatus);

        // Check initial status
        updateStatus();
    }

    /**
     * Check if the app is running as an installed PWA
     * @returns {boolean} True if running as installed app
     */
    function isInstalledPWA() {
        // Check for standalone display mode (installed PWA).
        // Note: do NOT check '(display-mode: fullscreen)' here — on macOS the
        // browser's own fullscreen mode matches it too (Chrome and Firefox),
        // which would wrongly hide the share/download buttons. The manifest uses
        // display: standalone, so installed PWAs still match below.
        return window.matchMedia('(display-mode: standalone)').matches ||
               window.navigator.standalone === true; // iOS Safari
    }

    /**
     * Generate the share URL for the current content
     * @param {boolean} allowDownload - Whether to include the download parameter
     * @param {boolean} includeTeacher - Whether to offer the teacher-layer selector (?exe-teacher=1)
     * @param {boolean} fullscreen - Whether to hide the toolbar (fullscreen mode)
     * @param {boolean} presentation - Whether to open the package in presentation mode (?exe-presentation=1)
     * @returns {string} The share URL
     */
    function generateShareUrl(allowDownload = false, includeTeacher = false, fullscreen = false, presentation = false) {
        const baseUrl = window.location.origin + window.location.pathname;
        const resourceUrl = state.contentFromUrl;
        let url = `${baseUrl}?url=${encodeURIComponent(resourceUrl)}`;
        if (allowDownload) {
            url += '&download=1';
        }
        if (includeTeacher) {
            url += '&exe-teacher=1';
        }
        if (fullscreen) {
            url += '&fullscreen=1';
        }
        if (presentation) {
            url += '&exe-presentation=1';
        }
        return url;
    }

    /**
     * Show or hide the share button based on conditions
     */
    function updateShareButtonVisibility() {
        // Show only if: content loaded from URL AND not installed PWA
        const shouldShow = state.contentFromUrl && !isInstalledPWA();

        if (shouldShow) {
            elements.btnShare.classList.remove('d-none');
        } else {
            elements.btnShare.classList.add('d-none');
        }
    }

    /**
     * Show or hide the download button based on conditions
     */
    function updateDownloadButtonVisibility() {
        // Check if download is enabled via URL parameter
        const urlParams = new URLSearchParams(window.location.search);
        const downloadEnabled = urlParams.get('download') === '1';

        // Show only if: download enabled via URL AND content loaded from URL AND not installed PWA
        const shouldShow = downloadEnabled && state.contentFromUrl && !isInstalledPWA();

        if (shouldShow) {
            elements.btnDownload.classList.remove('d-none');
        } else {
            elements.btnDownload.classList.add('d-none');
        }
    }

    /**
     * Download the original file from the source URL
     */
    function downloadOriginalFile() {
        if (!state.contentFromUrl) {
            return;
        }

        const link = document.createElement('a');
        link.href = URL.createObjectURL(state.source.file);
        link.download = state.source.file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }

    /**
     * Open the share modal with the generated URL
     */
    function openShareModal() {
        // Reset to default state: navbar visible, sub-options at their defaults
        elements.navbarCheck.checked = true;
        elements.navbarOptions.classList.remove('d-none');
        elements.allowDownloadCheck.checked = config.allowDownloadByDefault;
        elements.allowTeacherCheck.checked = isTeacherModeEnabled();
        elements.presentationCheck.checked = isPresentationModeRequested();

        // Regenerate the share URL from the current checkbox states
        const refreshShareUrl = (showUpdated) => {
            const navbarOn = elements.navbarCheck.checked;
            elements.shareUrlInput.value = generateShareUrl(
                navbarOn && elements.allowDownloadCheck.checked,
                navbarOn && elements.allowTeacherCheck.checked,
                !navbarOn,
                elements.presentationCheck.checked
            );
            if (showUpdated) {
                elements.copySuccess.classList.add('d-none');
                elements.linkUpdated.classList.remove('d-none');
                setTimeout(() => {
                    elements.linkUpdated.classList.add('d-none');
                }, 2000);
            }
        };

        // Generate URL with initial checkbox states
        refreshShareUrl(false);

        // Hide feedback messages
        elements.copySuccess.classList.add('d-none');
        elements.linkUpdated.classList.add('d-none');

        // Re-bind change listeners, cloning each checkbox to avoid duplicate handlers
        ['navbarCheck', 'allowDownloadCheck', 'allowTeacherCheck', 'presentationCheck'].forEach((key) => {
            const fresh = elements[key].cloneNode(true);
            elements[key].parentNode.replaceChild(fresh, elements[key]);
            elements[key] = fresh;
        });

        // Navbar toggle: hide/show sub-options and restore previous state
        let savedDownload = null;
        let savedTeacher = null;
        elements.navbarCheck.addEventListener('change', () => {
            if (!elements.navbarCheck.checked) {
                savedDownload = elements.allowDownloadCheck.checked;
                savedTeacher = elements.allowTeacherCheck.checked;
                elements.navbarOptions.classList.add('d-none');
            } else {
                elements.navbarOptions.classList.remove('d-none');
                if (savedDownload !== null) elements.allowDownloadCheck.checked = savedDownload;
                if (savedTeacher !== null) elements.allowTeacherCheck.checked = savedTeacher;
            }
            refreshShareUrl(true);
        });
        elements.allowDownloadCheck.addEventListener('change', () => refreshShareUrl(true));
        elements.allowTeacherCheck.addEventListener('change', () => refreshShareUrl(true));
        elements.presentationCheck.addEventListener('change', () => refreshShareUrl(true));

        // Initialize tooltips for the info icons (idempotent)
        elements.shareModal.querySelectorAll('.share-info-icon').forEach((el) => {
            bootstrap.Tooltip.getOrCreateInstance(el);
        });

        const modal = new bootstrap.Modal(elements.shareModal);
        modal.show();
    }

    /**
     * Copy the share URL to clipboard
     */
    async function copyShareUrl() {
        try {
            await navigator.clipboard.writeText(elements.shareUrlInput.value);
            elements.copySuccess.classList.remove('d-none');

            // Hide success message after 3 seconds
            setTimeout(() => {
                elements.copySuccess.classList.add('d-none');
            }, 3000);
        } catch (err) {
            console.error('[App] Failed to copy URL:', err);
            // Fallback: select the text for manual copy
            elements.shareUrlInput.select();
        }
    }

    // Send one snapshot to the exact same-origin shell, even when IndexedDB is unavailable.
    function openInNewWindow() {
        const url = new URL(location.href);
        url.hash = 'detached';
        const tab = window.open(url, '_blank');
        if (!tab) return;
        const { source, position } = state;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        window.addEventListener('message', event => {
            if (event.origin !== location.origin || event.source !== tab || event.data !== 'viewer-ready') return;
            clearTimeout(timer);
            controller.abort();
            tab.postMessage({ source, position }, location.origin);
        }, { signal: controller.signal });
    }

    function receiveCourse() {
        const parent = window.opener;
        const timer = setTimeout(() => {
            window.removeEventListener('message', receive);
            showError('errors.processingFailed');
        }, 15000);
        function receive(event) {
            if (event.source !== parent || event.origin !== location.origin || !event.data?.source) return;
            clearTimeout(timer);
            window.removeEventListener('message', receive);
            window.opener = null;
            openCourse(event.data.source, event.data.position);
        }
        window.addEventListener('message', receive);
        parent.postMessage('viewer-ready', location.origin);
    }

    function resetApplication() {
        state.generation++;
        state.source = null;
        state.contentFromUrl = null;
        state.currentPackageName = null;
        state.isRestoredContent = false;
        closeViewer();
        history.replaceState({ welcome: true }, '');
        if (location.hash !== '#detached') {
            savedCourse(getBasePath(), null).catch(() => showError('errors.clearFailed'));
        }
    }

    function handlePopState({ state: entry }) {
        if (entry?.welcome || entry?.generation !== state.generation) {
            closeViewer();
        } else if (entry.position && state.source) {
            if (!state.viewer) {
                openCourse(state.source, entry.position, state.isRestoredContent);
            } else {
                if (state.viewer.navigate(entry.position)) state.position = entry.position;
            }
        }
    }

    /**
     * Set up iframe navigation tracking
     */
    function setupIframeHistoryTracking() {
        elements.contentFrame.addEventListener('load', () => {
            // Presentation mode: let the keys reach the content without clicking it first,
            // unless the user is working in eXeViewer's own interface (a hidden element
            // does not count) or, when embedded, in the host page. Not when the viewer is
            // hidden (resetApplication() loads about:blank)
            const active = document.activeElement;
            const ownsFocus = window.top === window || document.hasFocus();
            if (isPresentationModeRequested() && ownsFocus &&
                    !elements.viewerContainer.classList.contains('d-none') &&
                    (!active || active === document.body || active === elements.contentFrame ||
                     active.getClientRects().length === 0)) {
                elements.contentFrame.focus({ preventScroll: true });
            }
        });

        // Listen for browser back/forward buttons
        window.addEventListener('popstate', handlePopState);
    }

    /**
     * Initialize the application
     */
    async function init() {
        console.log('[App] Initializing eXeViewer...');
        console.log('[App] Base path:', getBasePath());

        // Initialize DOM elements
        initElements();

        // Initialize i18n with available languages from config
        // Embed mode has no language selector: the link or the deployment may fix the language
        await i18n.init(config.availableLanguages, config.embedMode ? getEmbedLanguage() : null);

        // Update footer with dynamic links (after i18n is ready)
        updateFooter();

        // Update URL label based on GAS proxy configuration
        updateUrlLabel();

        // Listen for language changes to update footer, URL label, restored content name, and error message
        window.addEventListener('languagechange', () => {
            updateFooter();
            updateUrlLabel();
            updateRestoredContentName();
            updateErrorMessage();
            updateStorageWarningMessage();
        });

        // Set up event listeners
        setupEventListeners();

        // Embed mode shows nothing else: show progress while the Service
        // Worker is set up, before the download itself starts
        if (config.embedMode && new URLSearchParams(window.location.search).get('url')) {
            showLoading(i18n.t('loading.loadingContent'));
        }

        const installation = registerServiceWorker().catch(error => {
            console.warn('[App] Offline installation unavailable:', error.message);
        });
        if (config.embedMode) await installation;

        // Check for URL parameter and auto-load if present
        const urlParams = new URLSearchParams(window.location.search);

        // Detect fullscreen mode (?fullscreen=1) and apply body class immediately
        if (urlParams.get('fullscreen') === '1') {
            state.fullscreenMode = true;
            document.body.classList.add('fullscreen-mode');
        }

        // Once it has its course the window lets go of its opener. A reload opens the saved one, if it is the same.
        if (!config.embedMode && location.hash === '#detached' && window.opener) {
            receiveCourse();
        } else if (urlParams.get('url')) {
            await checkUrlParameter();
        } else if (config.embedMode) {
            // Embed mode only shows ?url= content, never a restored package
            showError('errors.embedNoUrl');
        } else if (config.autoRestoreContent) {
            try {
                const source = await savedCourse(getBasePath());
                if (!source || state.generation !== 0) return;
                const detached = location.hash === '#detached';
                if (detached && source.id !== history.state?.courseId) {
                    history.replaceState({ welcome: true }, '');
                    return;
                }
                await openCourse(source, detached ? history.state.position : undefined, true);
            } catch (error) {
                console.warn('[App] Browser storage unavailable:', error.message);
            }
        }
    }

    /**
     * Check for URL parameter and auto-load content if present
     * Supports: ?url=... query parameter
     */
    async function checkUrlParameter() {
        const urlParams = new URLSearchParams(window.location.search);
        const urlToLoad = urlParams.get('url');

        if (urlToLoad) {
            console.log('[App] URL parameter detected:', urlToLoad);
            // Set the URL in the input field
            elements.urlInput.value = urlToLoad;
            // Trigger the download and wait for completion
            await downloadFromUrl(urlToLoad);
        }
    }

    // Start the application when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
