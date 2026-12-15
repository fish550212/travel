function initializeHeaderScroll() {
    const header = document.querySelector('body > header');
    if (!header) return;

    const panes = [...document.querySelectorAll('.trip-pane-scroll')];
    const update = () => {
        const scrolled = window.scrollY > 0 || document.body.scrollTop > 0 ||
            panes.some(pane => pane.clientHeight > 0 && pane.scrollTop > 0);
        header.toggleAttribute('data-scrolled', scrolled);
    };

    window.addEventListener('scroll', update, {capture: true, passive: true});
    window.addEventListener('resize', update);
    window.addEventListener('pageshow', update);
    update();
}

initializeHeaderScroll();

function initializeAccount({refreshAccount, reportError, handleLinks = false}) {
    let signedIn;
    const accountLink = new URLSearchParams(window.location.hash.slice(1));
    let loginReturn = handleLinks ? accountLink.get('login') : null;
    let resetToken;
    let verificationToken;
    if (loginReturn && !/^\/code_artifact\.html(?:\?trip=trip-[a-f0-9-]{36})?(?:#share=[a-f0-9-]{72}|#new-trip)?$/.test(loginReturn)) {
        loginReturn = null;
    }
    const accountButton = document.getElementById('account-button');
    const accountMenu = document.getElementById('account-menu');
    const accountTheme = document.getElementById('account-theme');
    const themeKey = account => `yougo-theme:${account.id}`;
    const accountLogout = document.getElementById('account-logout');
    const accountMenuClose = document.getElementById('account-menu-close');
    const modalAccountMenu = window.matchMedia('(width < 1024px)');
    const accountDialog = document.getElementById('account-dialog');
    const accountForm = document.getElementById('account-form');
    const accountStatus = document.getElementById('account-status');
    const accountSubmit = document.getElementById('account-submit');
    const resetCooldownKey = 'yilan-password-reset-cooldown';
    const resetCooldownMs = 60_000;
    let resetCooldownUntil = Number(sessionStorage.getItem(resetCooldownKey)) || 0;
    let resetCooldownTimer;
    const accountEmail = accountForm.elements.namedItem('email');
    const accountPassword = accountForm.elements.namedItem('password');
    const rememberAccount = accountForm.elements.namedItem('remember');
    const currentPassword = accountForm.elements.namedItem('currentPassword');
    const confirmPassword = accountForm.elements.namedItem('confirmPassword');
    const accountName = accountForm.elements.namedItem('displayName');
    const manageAccountsButton = document.getElementById('open-manage-accounts');
    const adminPasskeyDialog = document.getElementById('admin-passkey-dialog');
    const manageAccountsDialog = document.getElementById('manage-accounts-dialog');
    const managedAccountsList = document.getElementById('managed-accounts-list');
    const managedAccountRow = document.getElementById('managed-account-row');
    const manageAccountsStatus = document.getElementById('manage-accounts-status');
    const managedAccountsPage = document.getElementById('managed-accounts-page');
    const managedAccountsPrev = document.getElementById('managed-accounts-prev');
    const managedAccountsNext = document.getElementById('managed-accounts-next');
    const editManagedAccountDialog = document.getElementById('edit-managed-account-dialog');
    const editManagedAccountForm = document.getElementById('edit-managed-account-form');
    const editManagedAccountStatus = document.getElementById('edit-managed-account-status');
    const managedAccountSubmit = editManagedAccountForm.querySelector('[type="submit"]');
    const deleteManagedAccountDialog = document.getElementById('delete-managed-account-dialog');
    const deleteManagedAccountForm = document.getElementById('delete-managed-account-form');
    const deleteManagedAccountStatus = document.getElementById('delete-managed-account-status');
    const adminAccountsPath = './api/admin/accounts';
    let managedPage = 1;
    let managedAccountsRequest;
    let managedAccount;

    for (const dialog of [accountDialog, manageAccountsDialog, editManagedAccountDialog, deleteManagedAccountDialog]) {
        dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    }

    {
        const dialog = accountDialog;
        let startedOnBackdrop = false;
        const isBackdrop = event => {
            if (event.target !== dialog) return false;
            const {left, right, top, bottom} = dialog.getBoundingClientRect();
            return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
        };
        dialog.addEventListener('pointerdown', event => {
            startedOnBackdrop = isBackdrop(event);
        });
        dialog.addEventListener('click', event => {
            if (startedOnBackdrop && isBackdrop(event)) dialog.close();
            startedOnBackdrop = false;
        });
    }

    function updateResetButton() {
        clearTimeout(resetCooldownTimer);
        if (accountSubmit.value !== 'reset') return;

        const remaining = Math.max(0, resetCooldownUntil - Date.now());
        accountSubmit.disabled = remaining > 0;
        accountSubmit.textContent = remaining
            ? `重新寄送（${Math.ceil(remaining / 1000)} 秒）`
            : '寄送重設信';
        if (remaining) {
            resetCooldownTimer = setTimeout(updateResetButton, remaining % 1000 || 1000);
        }
    }

    function showAccountMode(mode) {
        const login = mode === 'login';
        const reset = mode === 'reset';
        const register = mode === 'register';
        const registrationSent = mode === 'registration-sent';
        const verify = mode === 'verify';
        const changePassword = mode === 'change-password';
        const changeName = mode === 'change-name';
        const newPassword = mode === 'new-password' || changePassword;
        const hideEmail = newPassword || verify || registrationSent || changeName;
        const hidePassword = reset || registrationSent || changeName;
        document.getElementById('account-email-field').hidden = hideEmail;
        accountEmail.disabled = hideEmail;
        accountEmail.value = '';
        document.getElementById('account-confirm-field').hidden = !newPassword;
        confirmPassword.disabled = !newPassword;
        confirmPassword.value = '';
        document.getElementById('account-email-label').textContent = register ? '註冊帳號' : '帳號';
        document.getElementById('account-password-label').textContent = register ? '註冊密碼' : newPassword ? '新密碼' : '密碼';
        accountPassword.placeholder = register ? '輸入註冊密碼' : '輸入密碼';
        document.getElementById('account-name-field').hidden = !register && !changeName;
        accountName.disabled = !register && !changeName;
        document.getElementById('account-current-password-field').hidden = !changePassword;
        currentPassword.disabled = !changePassword;
        currentPassword.value = '';
        const title = {login:'登入',register:'註冊帳號',reset:'忘記密碼','new-password':'設定新密碼',
            verify:'完成註冊','registration-sent':'註冊帳號','change-password':'修改密碼','change-name':'編輯名稱'}[mode];
        document.getElementById('account-title').textContent = title;
        document.getElementById('account-password-field').hidden = hidePassword;
        document.getElementById('account-remember-field').hidden = !login;
        rememberAccount.disabled = !login;
        rememberAccount.checked = false;
        hidePasswords(accountForm);
        document.getElementById('account-links').hidden = !login;
        document.getElementById('account-back').hidden = login || changePassword || changeName;
        document.getElementById('account-cancel').hidden = !login && !changePassword && !changeName;
        accountPassword.disabled = hidePassword;
        accountPassword.value = '';
        accountPassword.autocomplete = login || verify ? 'current-password' : 'new-password';
        const setsPassword = register || newPassword;
        accountPassword.minLength = setsPassword ? 8 : 6;
        if (setsPassword) accountPassword.pattern = '(?=.*[A-Za-z])(?=.*[0-9]).{8,128}';
        else accountPassword.removeAttribute('pattern');
        document.getElementById('account-new-password-hint').hidden = !setsPassword;
        accountStatus.textContent = '';
        accountSubmit.value = mode;
        accountSubmit.textContent = reset ? '寄送重設信' : newPassword ? '儲存新密碼' : changeName ? '儲存' : title;
        accountSubmit.hidden = registrationSent;
        accountSubmit.disabled = registrationSent;
        updateResetButton();
    }

    function clearAccountLink() {
        resetToken = verificationToken = null;
        const {accountLink: savedLink, ...state} = history.state ?? {};
        if (savedLink) history.replaceState(state, '', location.href);
    }

    for (const button of accountForm.querySelectorAll('[data-account-mode]')) {
        button.addEventListener('click', () => {
            const mode = button.dataset.accountMode;
            if (mode === 'login') clearAccountLink();
            showAccountMode(mode);
            (mode === 'register' ? accountName : accountEmail).focus();
        });
    }

    function openAccount(mode = verificationToken ? 'verify' : resetToken ? 'new-password' : 'login') {
        accountForm.reset();
        showAccountMode(mode);
        if (!accountDialog.open) accountDialog.showModal();
        if (mode === 'verify') accountStatus.textContent = '請輸入註冊時設定的密碼以完成驗證。';
    }

    function openLinkedAccountForm(link, savedLink) {
        const urlLink = {reset:link.get('reset'),verify:link.get('verify')};
        const hasUrlLink = urlLink.reset || urlLink.verify;
        const activeLink = hasUrlLink ? urlLink : savedLink;
        if (!activeLink?.reset && !activeLink?.verify) return;

        resetToken = activeLink.reset;
        verificationToken = activeLink.verify;
        if (hasUrlLink) {
            history.replaceState({...history.state,accountLink:activeLink}, '', location.pathname + location.search);
        }
        openAccount();
        accountPassword.focus();
    }

    async function changeAccount(action, fields = {}) {
        const response = await fetch('./api/account', {
            method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({action,...fields})
        });
        if (!response.ok) {
            if (action === 'reset' && response.status === 404) throw new Error('查無此帳號，請確認輸入的信箱。');
            if (action === 'register' && response.status === 503) throw new Error('目前無法寄送驗證信，請稍後再試。');
            if (action === 'register' && response.status === 409) {
                const result = await response.json().catch(() => null);
                throw new Error(result?.error === 'Verification already requested'
                    ? '此信箱已申請註冊，請查收驗證信，或稍後再試。'
                    : '此信箱已註冊，請返回登入或使用忘記密碼。');
            }
            if (action === 'verify' && response.status === 410) throw new Error('驗證連結無效或已過期，請重新註冊。');
            if (action === 'verify' && response.status === 401) throw new Error('請輸入註冊時設定的密碼。');
            if (action === 'change-password' && response.status === 401) throw new Error('目前密碼不正確。');
            if (['change-password','change-name'].includes(action) && response.status === 403) {
                throw new Error('登入已失效，請重新登入。');
            }
            if (action === 'change-name' && response.status === 400) throw new Error('請輸入 1 至 50 字的名稱。');
            const errors = {400:'請檢查信箱、密碼和使用者名稱。',401:'信箱或密碼錯誤。',409:'此信箱已註冊。',429:'嘗試次數過多，請稍後再試。'};
            const resetErrors = {400:'請檢查信箱或密碼格式。',410:'重設連結無效或已過期，請重新申請。',503:'目前無法寄送重設信，請稍後再試。'};
            const message = (action === 'reset' || action === 'new-password') && resetErrors[response.status];
            throw new Error(message || errors[response.status] || '目前無法完成帳號操作。');
        }
        if (action === 'new-password') return response.json();
        if (['reset','register','change-password'].includes(action)) return;
        if (action === 'logout') applyTheme(false);
        if (['login','verify'].includes(action)) restoreTheme((await response.json()).account);
        if (action === 'verify') clearAccountLink();
        if (['login','verify'].includes(action) && loginReturn) {
            window.location.replace(loginReturn);
            return;
        }
        await refreshAccount(action);
    }

    function setAccountMenu(open) {
        if (open && !accountMenu.open) {
            document.getElementById('account-info-name').textContent = signedIn.displayName || '未設定';
            document.getElementById('account-info-email').textContent = signedIn.email;
            const modal = modalAccountMenu.matches;
            accountMenuClose.hidden = !modal;
            if (modal) accountMenu.showModal();
            else accountMenu.show();
        } else if (!open && accountMenu.open) {
            accountMenu.close();
        }
        if (signedIn) accountButton.setAttribute('aria-expanded', String(open));
        else accountButton.removeAttribute('aria-expanded');
    }

    function open() {
        if (!signedIn) { openAccount(); return; }
        setAccountMenu(!accountMenu.open);
    }
    accountButton.addEventListener('click', open);

    document.addEventListener('click', event => {
        if (accountMenu.open && (event.target === accountMenu ||
            (!accountButton.contains(event.target) && !accountMenu.contains(event.target)))) {
            setAccountMenu(false);
        }
    });

    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !accountMenu.open) return;
        event.preventDefault();
        setAccountMenu(false);
        accountButton.focus();
    });

    modalAccountMenu.addEventListener('change', () => {
        if (!accountMenu.open) return;
        setAccountMenu(false);
        accountButton.focus();
    });

    accountMenuClose.addEventListener('click', () => {
        setAccountMenu(false);
        accountButton.focus();
    });

    accountLogout.addEventListener('click', async () => {
        setAccountMenu(false);
        accountButton.disabled = true;
        try { await changeAccount('logout'); }
        catch (error) { reportError(error.message); }
        finally {
            accountButton.disabled = false;
            accountButton.focus();
        }
    });

    document.getElementById('open-change-password').addEventListener('click', () => {
        setAccountMenu(false);
        openAccount('change-password');
        currentPassword.focus();
    });

    document.getElementById('open-change-name').addEventListener('click', () => {
        setAccountMenu(false);
        openAccount('change-name');
        accountName.value = signedIn.displayName ?? '';
        accountName.focus();
    });

    function openManagedAccountEditor(account = null) {
        managedAccount = account;
        const creating = !account;
        const {email,displayName,password} = editManagedAccountForm.elements;
        const address = document.getElementById('managed-account-email');
        address.hidden = creating;
        address.textContent = account?.email ?? '';
        document.getElementById('edit-managed-account-title').textContent = creating ? '建立帳號' : '編輯帳號';
        document.getElementById('managed-account-email-field').hidden = !creating;
        document.getElementById('open-delete-managed-account').hidden = creating || account.id === signedIn?.id;
        document.getElementById('managed-account-password-hint').textContent = creating
            ? '至少 8 個字元，且須同時包含英文字母與數字。'
            : '留空會保留原密碼。新密碼至少 8 個字元，且須同時包含英文字母與數字。';
        email.disabled = !creating;
        email.required = creating;
        const nameLabel = creating ? '使用者名稱' : '帳號名稱';
        document.getElementById('managed-account-name-label').textContent = nameLabel;
        displayName.placeholder = '輸入' + nameLabel;
        displayName.defaultValue = account?.displayName ?? '';
        password.required = creating;
        password.placeholder = creating ? '輸入密碼' : '輸入新密碼';
        managedAccountSubmit.textContent = creating ? '建立' : '儲存';
        editManagedAccountForm.reset();
        editManagedAccountDialog.showModal();
        if (creating) displayName.focus();
    }
    document.getElementById('open-create-managed-account').addEventListener('click', () => openManagedAccountEditor());

    async function loadManagedAccounts(page, message = '') {
        managedAccountsRequest?.abort();
        const request = new AbortController();
        managedAccountsRequest = request;
        managedAccountsPrev.disabled = managedAccountsNext.disabled = true;
        managedAccountsList.setAttribute('aria-busy', 'true');
        manageAccountsStatus.textContent = '載入帳號中…';
        try {
            const response = await fetch(adminAccountsPath + '?page=' + page, {signal:request.signal});
            if (response.status === 403) throw new Error('請重新開啟管理帳號並完成管理員驗證。');
            if (!response.ok) throw new Error('暫時無法載入帳號。');
            const {accounts, page:currentPage, pageCount, total} = await response.json();
            if (request.signal.aborted) return;
            managedAccountsList.replaceChildren(...accounts.map(account => {
                const row = managedAccountRow.content.firstElementChild.cloneNode(true);
                const button = row.querySelector('button');
                button.setAttribute('aria-label', '編輯帳號 ' + account.email);
                button.addEventListener('click', () => openManagedAccountEditor(account));
                row.cells[1].textContent = account.displayName || '未設定';
                row.cells[2].textContent = account.email;
                return row;
            }));
            managedPage = currentPage;
            managedAccountsPage.textContent = `第 ${currentPage}／${pageCount} 頁，共 ${total} 筆`;
            managedAccountsPrev.disabled = currentPage === 1;
            managedAccountsNext.disabled = currentPage === pageCount;
            manageAccountsStatus.textContent = total ? message : '目前沒有帳號。';
        } catch (error) {
            if (request.signal.aborted) return;
            managedAccountsList.replaceChildren();
            managedAccountsPage.textContent = '';
            manageAccountsStatus.textContent = error instanceof TypeError ? '暫時無法載入帳號。' : error.message;
        } finally {
            if (managedAccountsRequest === request) managedAccountsList.removeAttribute('aria-busy');
        }
    }

    function openManagedAccounts() {
        adminPasskeyDialog.close();
        manageAccountsDialog.showModal();
        void loadManagedAccounts(1);
    }

    const adminPasskey = Object.fromEntries(['status','setup','send','email-code','register','activate','backup','confirm','enable','restart',
        'challenge','verify','recovery','recover','replace','continue'].map(name => [name, document.getElementById('admin-passkey-' + name)]));
    let adminPasskeyState;
    let adminPasskeyOperation;
    let preparedActivation;

    async function withAdminTimeout(operationSignal, milliseconds, run) {
        const controller = new AbortController();
        const cancel = () => controller.abort(operationSignal.reason);
        if (operationSignal?.aborted) cancel();
        else operationSignal?.addEventListener('abort',cancel,{once:true});
        const timer = setTimeout(() => controller.abort(new DOMException('操作逾時','TimeoutError')),milliseconds);
        try { return await run(controller.signal); }
        finally {
            clearTimeout(timer);
            operationSignal?.removeEventListener('abort',cancel);
        }
    }

    async function adminPasskeyRequest(action, fields = {}, operationSignal) {
        return withAdminTimeout(operationSignal,12_000,async signal => {
            const response = await fetch('./api/admin/passkey', action ? {method:'POST', headers:{'Content-Type':'application/json'},
                body:JSON.stringify({action,...fields}),signal} : {cache:'no-store',signal});
            if (response.ok) return response.json();
            const result = await response.json().catch(() => ({}));
            signal.throwIfAborted();
            const messages = {'Passkey setup authorization required':'請確認信箱驗證碼，或重新驗證通行密鑰。',
                'Passkey challenge expired':'驗證已過期，請重新操作。','Passkey setup expired':'設定已過期，請重新寄送驗證碼。',
                'Passkey activation expired':'啟用期限已過，請按「重新設定」再建立通行密鑰。',
                'Passkey verification failed':'裝置未能驗證這把通行密鑰，請確認選用剛建立的通行密鑰，再重試。',
                'Passkey unavailable':'找不到可驗證的通行密鑰，請重新開啟管理帳號。',
                'Invalid recovery code':'備用碼不正確或已使用。',
                'Email delivery unavailable':'目前無法寄送設定驗證碼。','Too many attempts':'操作太頻繁，請稍後再試。'};
            throw new Error(messages[result.error] || '通行密鑰操作未完成，請重試。');
        });
    }

    async function browserPasskey(options, registering, operationSignal) {
        const parse = registering ? window.PublicKeyCredential?.parseCreationOptionsFromJSON
            : window.PublicKeyCredential?.parseRequestOptionsFromJSON;
        if (!parse) throw new Error('此瀏覽器無法驗證通行密鑰，請更新瀏覽器或改用備用碼。');
        const publicKey = parse.call(window.PublicKeyCredential, options);
        adminPasskey.status.textContent = '請在瀏覽器或裝置的通行密鑰視窗完成驗證。';
        const credential = await withAdminTimeout(operationSignal,(publicKey.timeout ?? 30_000) + 5000,signal =>
            registering ? navigator.credentials.create({publicKey,signal}) : navigator.credentials.get({publicKey,signal}));
        if (!credential?.toJSON) throw new Error('通行密鑰驗證未完成。');
        return credential.toJSON();
    }

    function showAdminPasskey(state) {
        adminPasskeyState = state;
        const activating = !!state?.pendingActivation;
        adminPasskey.setup.hidden = !state || state.enabled || activating;
        adminPasskey.send.hidden = adminPasskey['email-code'].parentElement.hidden = !!state?.enabled;
        adminPasskey.activate.hidden = !activating;
        adminPasskey.backup.parentElement.hidden = !adminPasskey.backup.value;
        adminPasskey.challenge.hidden = !state?.enabled || state.verified || !state.sameSite || activating;
        adminPasskey.replace.hidden = !state?.verified || activating;
        adminPasskey.continue.hidden = !state || (state.enabled && !state.verified) || activating;
        adminPasskey.continue.textContent = state?.enabled ? '進入管理帳號' : '稍後設定';
        adminPasskey.status.textContent = !state ? '載入中…' : !state.sameSite
            ? '請從原先設定通行密鑰的網站進入管理帳號。' : activating
            ? '請貼上已儲存的備用碼，再驗證並啟用通行密鑰。' : state.enabled
            ? state.verified ? '管理員驗證已完成。' : '請驗證通行密鑰後再管理帳號。'
            : '請先用電子郵件驗證碼設定通行密鑰。';
    }

    async function runAdminPasskeyAction(action, pendingMessage) {
        if (adminPasskeyOperation) return;
        const controller = new AbortController();
        adminPasskeyOperation = controller;
        const buttons = adminPasskeyDialog.querySelectorAll('button:not([data-close])');
        for (const button of buttons) button.disabled = true;
        if (pendingMessage) adminPasskey.status.textContent = pendingMessage;
        try { await action(controller.signal); }
        catch (error) {
            const messages = {NotAllowedError:'通行密鑰操作已取消或逾時。',
                TimeoutError:'操作逾時，請稍後重試。',
                InvalidStateError:'此驗證裝置已有通行密鑰，請使用另一個裝置或安全金鑰。',
                SecurityError:'請從正式網站開啟管理帳號，再設定通行密鑰。'};
            if (!controller.signal.aborted) adminPasskey.status.textContent = messages[error.name] || error.message;
        } finally {
            if (adminPasskeyOperation === controller) {
                adminPasskeyOperation = undefined;
                for (const button of buttons) button.disabled = false;
            }
        }
    }

    manageAccountsButton.addEventListener('click', () => {
        setAccountMenu(false);
        for (const name of ['email-code','backup','confirm','recovery']) adminPasskey[name].value = '';
        showAdminPasskey(null);
        adminPasskeyDialog.showModal();
        void runAdminPasskeyAction(async signal => showAdminPasskey(await adminPasskeyRequest(undefined,{},signal)));
    });
    adminPasskeyDialog.querySelector('[data-close]').addEventListener('click', () => adminPasskeyDialog.close());
    adminPasskey.continue.addEventListener('click', openManagedAccounts);
    adminPasskey.send.addEventListener('click', () => runAdminPasskeyAction(async signal => {
        await adminPasskeyRequest('send-code',{},signal);
        adminPasskey.status.textContent = '設定驗證碼已寄出，五分鐘內有效。';
        adminPasskey['email-code'].focus();
    }, '正在寄送設定驗證碼…'));
    adminPasskey.replace.addEventListener('click', () => {
        adminPasskey.setup.hidden = false;
        adminPasskey.replace.hidden = true;
        adminPasskey.status.textContent = '建立新通行密鑰後，請儲存並確認新的備用碼。';
    });
    adminPasskey.restart.addEventListener('click', () => {
        preparedActivation = undefined;
        adminPasskey.backup.value = adminPasskey.confirm.value = '';
        showAdminPasskey({...adminPasskeyState,pendingActivation:false});
        if (adminPasskeyState.verified) adminPasskey.replace.click();
    });
    adminPasskey.register.addEventListener('click', () => runAdminPasskeyAction(async signal => {
        const code = adminPasskey['email-code'].value.trim().toLowerCase();
        const {options} = await adminPasskeyRequest('register-options',{code},signal);
        const credential = await browserPasskey(options,true,signal);
        adminPasskey.status.textContent = '正在確認通行密鑰…';
        const {recoveryCode} = await adminPasskeyRequest('register',{credential},signal);
        adminPasskey.backup.value = recoveryCode;
        adminPasskey.confirm.value = '';
        showAdminPasskey({...adminPasskeyState,pendingActivation:true});
        adminPasskey.status.textContent = '請儲存備用碼並貼到下方，再驗證通行密鑰。';
        adminPasskey.backup.select();
        preparedActivation = adminPasskeyRequest('verify-options',{activate:true},signal)
            .then(result => ({options:result.options,freshUntil:Date.now() + 4 * 60_000}), () => null);
    }, '正在準備建立通行密鑰…'));
    async function verifyAdminPasskey(activate, signal) {
        const code = adminPasskey.confirm.value.trim().toLowerCase();
        if (activate && (!/^[a-f0-9]{32}$/.test(code) || (adminPasskey.backup.value && code !== adminPasskey.backup.value))) {
            throw new Error('請貼上已儲存的備用碼。');
        }
        const prepared = activate ? preparedActivation : null;
        preparedActivation = undefined;
        const cached = await prepared;
        const options = cached?.freshUntil > Date.now() ? cached.options : (await adminPasskeyRequest('verify-options',{activate},signal)).options;
        const credential = await browserPasskey(options,false,signal);
        adminPasskey.status.textContent = '正在確認驗證結果…';
        await adminPasskeyRequest('verify',{credential,code},signal);
        adminPasskey.backup.value = adminPasskey.confirm.value = '';
        showAdminPasskey({...adminPasskeyState,enabled:true,verified:true,pendingActivation:false});
    }
    adminPasskey.enable.addEventListener('click', () => runAdminPasskeyAction(signal => verifyAdminPasskey(true),'正在準備啟用驗證…'));
    adminPasskey.verify.addEventListener('click', () => runAdminPasskeyAction(signal => verifyAdminPasskey(false),'正在準備驗證…'));
    adminPasskey.recover.addEventListener('click', () => runAdminPasskeyAction(async signal => {
        await adminPasskeyRequest('recover',{code:adminPasskey.recovery.value.trim().toLowerCase()},signal);
        adminPasskey.recovery.value = '';
        showAdminPasskey({...adminPasskeyState,verified:true,pendingActivation:false});
        adminPasskey.status.textContent = '備用碼已使用，請更換通行密鑰並儲存新備用碼。';
    }, '正在驗證備用碼…'));
    adminPasskeyDialog.addEventListener('close', () => {
        adminPasskeyOperation?.abort();
        preparedActivation = undefined;
        adminPasskey.backup.value = adminPasskey.confirm.value = adminPasskey.recovery.value = '';
    });
    manageAccountsDialog.addEventListener('close', () => {
        managedAccountsRequest?.abort();
        managedAccountsList.replaceChildren();
        managedAccountsPage.textContent = '';
        accountButton.focus();
    });
    managedAccountsPrev.addEventListener('click', () => void loadManagedAccounts(managedPage - 1));
    managedAccountsNext.addEventListener('click', () => void loadManagedAccounts(managedPage + 1));
    function showPassword(input, button, visible) {
        input.type = visible ? 'text' : 'password';
        const label = visible ? '隱藏密碼' : '顯示密碼';
        button.setAttribute('aria-label', label);
        button.title = label;
        const icon = button.firstElementChild;
        icon.classList.toggle('fa-eye', visible);
        icon.classList.toggle('fa-eye-slash', !visible);
    }
    function hidePasswords(form) {
        for (const button of form.querySelectorAll('.account-password-input button')) {
            showPassword(document.getElementById(button.getAttribute('aria-controls')), button, false);
        }
    }
    for (const form of [accountForm, editManagedAccountForm]) {
        for (const button of form.querySelectorAll('.account-password-input button')) {
            const input = document.getElementById(button.getAttribute('aria-controls'));
            button.addEventListener('click', () => showPassword(input, button, input.type === 'password'));
        }
    }
    accountDialog.addEventListener('close', () => {
        accountPassword.value = '';
        hidePasswords(accountForm);
    });
    editManagedAccountForm.addEventListener('reset', () => {
        editManagedAccountStatus.textContent = '';
        hidePasswords(editManagedAccountForm);
    });
    editManagedAccountDialog.addEventListener('close', () => editManagedAccountForm.reset());
    editManagedAccountDialog.addEventListener('cancel', event => {
        if (managedAccountSubmit.disabled) event.preventDefault();
    });
    editManagedAccountForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (managedAccountSubmit.disabled) return;
        const fields = Object.fromEntries(new FormData(editManagedAccountForm));
        const creating = !managedAccount;
        const email = managedAccount?.email ?? fields.email.trim();
        const controls = [...editManagedAccountForm.elements].filter(control => !control.disabled);
        editManagedAccountStatus.textContent = creating ? '建立中…' : '儲存中…';
        for (const control of controls) control.disabled = true;
        try {
            const response = await fetch(adminAccountsPath, {
                method:'POST', headers:{'Content-Type':'application/json'},
                body:JSON.stringify({action:creating ? 'create' : undefined,email,
                    displayName:fields.displayName,password:fields.password || undefined})
            });
            if (!response.ok) {
                const errors = {400:'請檢查信箱、帳號名稱及密碼。',403:'需要以管理者帳號登入。',404:'查無此帳號。',
                    409:'此信箱已註冊。'};
                editManagedAccountStatus.textContent = errors[response.status] || '暫時無法儲存帳號。';
                return;
            }
            const {signInAgain} = await response.json();
            editManagedAccountDialog.close();
            if (signInAgain) {
                manageAccountsDialog.close();
                await refreshAccount();
                openAccount('login');
                accountEmail.value = email;
                accountStatus.textContent = '密碼已更新，請用新密碼登入。';
                accountPassword.focus();
                return;
            }
            document.getElementById('manage-accounts-title').focus();
            await loadManagedAccounts(managedPage, creating ? '帳號已建立。' : '已儲存帳號變更。');
            if (email === signedIn?.email) await refreshAccount();
        } catch {
            editManagedAccountStatus.textContent = '暫時無法儲存帳號。';
        } finally {
            for (const control of controls) control.disabled = false;
        }
    });

    document.getElementById('open-delete-managed-account').addEventListener('click', () => {
        document.getElementById('delete-managed-account-email').textContent = managedAccount.email;
        deleteManagedAccountStatus.textContent = '';
        deleteManagedAccountDialog.showModal();
    });
    const confirmDeleteAccount = deleteManagedAccountForm.querySelector('[type="submit"]');
    deleteManagedAccountDialog.addEventListener('cancel', event => {
        if (confirmDeleteAccount.disabled) event.preventDefault();
    });
    deleteManagedAccountForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (confirmDeleteAccount.disabled) return;
        const {id,email} = managedAccount;
        deleteManagedAccountStatus.textContent = '刪除中…';
        for (const button of deleteManagedAccountForm.elements) button.disabled = true;
        try {
            const response = await fetch(adminAccountsPath, {
                method:'DELETE', headers:{'Content-Type':'application/json'}, body:JSON.stringify({id,email})
            });
            if (!response.ok) {
                const errors = {403:'需要以管理者帳號登入。',404:'找不到此帳號，請關閉視窗後重新載入帳號列表。'};
                deleteManagedAccountStatus.textContent = errors[response.status] || '暫時無法刪除帳號。';
                return;
            }
            const {signInAgain} = await response.json();
            deleteManagedAccountDialog.close();
            editManagedAccountDialog.close();
            if (signInAgain) {
                manageAccountsDialog.close();
                await refreshAccount('logout');
                return;
            }
            document.getElementById('manage-accounts-title').focus();
            await loadManagedAccounts(managedPage, '帳號已刪除。');
        } catch {
            deleteManagedAccountStatus.textContent = '暫時無法刪除帳號。';
        } finally {
            for (const button of deleteManagedAccountForm.elements) button.disabled = false;
        }
    });

    accountEmail.addEventListener('input', () => {
        if (accountSubmit.value === 'register' ||
            (accountSubmit.value === 'reset' && Date.now() >= resetCooldownUntil)) {
            accountStatus.textContent = '';
        }
    });

    accountForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (accountSubmit.disabled) return;
        const action = accountSubmit.value;
        const {confirmPassword:confirmation, ...fields} = Object.fromEntries(new FormData(accountForm));
        if (action === 'login') fields.remember = rememberAccount.checked;
        accountStatus.textContent = '';
        if (['new-password','change-password'].includes(action)) {
            if (fields.password !== confirmation) {
                accountStatus.textContent = '兩次輸入的密碼不一致。';
                confirmPassword.focus();
                return;
            }
            if (action === 'new-password') fields.token = resetToken;
        }
        if (action === 'verify') fields.token = verificationToken;
        for (const button of accountForm.querySelectorAll('button')) button.disabled = true;
        try {
            const result = await changeAccount(action, fields);
            if (action === 'reset') {
                resetCooldownUntil = Date.now() + resetCooldownMs;
                sessionStorage.setItem(resetCooldownKey, String(resetCooldownUntil));
                accountStatus.textContent = '已寄送密碼重設信';
                return;
            }
            if (action === 'register') {
                accountForm.reset();
                showAccountMode('registration-sent');
                accountStatus.textContent = '已寄送帳號驗證信，請開啟信中的連結完成註冊。';
                return;
            }
            if (['new-password','change-password'].includes(action)) {
                clearAccountLink();
                await refreshAccount();
                if (!accountDialog.open) return;
                showAccountMode('login');
                accountStatus.textContent = '密碼已更新，請用新密碼登入。';
                if (action === 'new-password') {
                    accountEmail.value = result.email ?? '';
                    accountPassword.value = fields.password;
                }
                (accountEmail.value ? accountSubmit : accountEmail).focus();
                return;
            }
            accountDialog.close();
            accountForm.reset();
            if (action === 'change-name' && signedIn) setAccountMenu(true);
        } catch (error) {
            if (!['reset','register'].includes(action) || accountEmail.value === fields.email) {
                accountStatus.textContent = error.message;
            }
        } finally {
            for (const button of accountForm.querySelectorAll('button')) button.disabled = false;
            accountSubmit.disabled = accountSubmit.hidden;
            updateResetButton();
            if (accountSubmit.value === 'registration-sent') document.getElementById('account-back').focus();
        }
    });


    function applyTheme(dark) {
        const root = document.documentElement;
        root.toggleAttribute('data-dark', dark);
        root.style.removeProperty('color-scheme');
        accountTheme.textContent = dark ? '淺色模式' : '深色模式';
        try { localStorage.setItem('yougo-page-theme', dark ? 'dark' : 'light'); }
        catch { /* The active page can still switch themes when storage is blocked. */ }
    }

    function restoreTheme(account) {
        let dark = false;
        try { dark = !!account?.id && localStorage.getItem(themeKey(account)) === 'dark'; }
        catch { /* Use the default theme when storage is blocked. */ }
        applyTheme(dark);
    }

    accountTheme.addEventListener('click', () => {
        if (!signedIn?.id) return;
        const dark = !document.documentElement.hasAttribute('data-dark');
        applyTheme(dark);
        try { localStorage.setItem(themeKey(signedIn), dark ? 'dark' : 'light'); }
        catch { /* The active page can still switch themes when storage is blocked. */ }
    });

    window.addEventListener('storage', event => {
        if (signedIn?.id && event.key === themeKey(signedIn)) applyTheme(event.newValue === 'dark');
    });

    function update({account, canManageAccounts}) {
        if (signedIn === undefined || account?.id !== signedIn?.id) restoreTheme(account);
        accountTheme.hidden = !account?.id;
        signedIn = account;
        manageAccountsButton.hidden = !canManageAccounts;
        accountButton.hidden = false;
        const label = account ? '帳戶選單' : '登入／註冊';
        accountButton.setAttribute('aria-label', label);
        accountButton.title = label;
        setAccountMenu(!!account && accountMenu.open);
    }

    if (handleLinks) {
        window.addEventListener('hashchange', () => {
            openLinkedAccountForm(new URLSearchParams(window.location.hash.slice(1)));
        });
        openLinkedAccountForm(accountLink, history.state?.accountLink);
    }

    return {
        openAccount, update,
        restoreLogin() {
            if (!loginReturn || resetToken || verificationToken) return;
            if (signedIn) window.location.replace(loginReturn);
            else openAccount();
        }
    };
}

function renderAccountSyncStatus(status, {text, icon, color}) {
    status.querySelector('#trip-sync-icon').className = ['fa-solid', icon, color].filter(Boolean).join(' ');
    status.querySelector('#trip-sync-text').textContent = text;
    status.title = text;
}

async function mountItineraryAccount(reportError) {
    async function readAccount() {
        const response = await fetch('./api/account');
        if (!response.ok) throw new Error('暫時無法載入帳戶。');
        return response.json();
    }

    const [source, state] = await Promise.all([fetch('./index.html'), readAccount()]);
    if (!source.ok) throw new Error('暫時無法載入帳戶。');
    const markup = new DOMParser().parseFromString(await source.text(), 'text/html');
    const menu = markup.getElementById('account-menu');
    menu.querySelector('#retry-trip-sync').remove();
    document.querySelector('.page-header-inner').append(menu);
    for (const id of ['account-dialog','admin-passkey-dialog','manage-accounts-dialog','managed-account-row','edit-managed-account-dialog','delete-managed-account-dialog']) {
        document.body.append(markup.getElementById(id));
    }

    const accountControls = initializeAccount({
        async refreshAccount(action) {
            if (action === 'login' || action === 'logout') {
                window.location.reload();
                return;
            }
            accountControls.update(await readAccount());
        },
        reportError
    });
    accountControls.update(state);
}
