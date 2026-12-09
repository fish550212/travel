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
    const currentPassword = accountForm.elements.namedItem('currentPassword');
    const confirmPassword = accountForm.elements.namedItem('confirmPassword');
    const accountName = accountForm.elements.namedItem('displayName');
    const manageAccountsButton = document.getElementById('open-manage-accounts');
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
        hidePasswords(accountForm);
        document.getElementById('account-links').hidden = !login;
        document.getElementById('account-back').hidden = login || changePassword || changeName;
        document.getElementById('account-cancel').hidden = !login && !changePassword && !changeName;
        accountPassword.disabled = hidePassword;
        accountPassword.value = '';
        accountPassword.autocomplete = login || verify ? 'current-password' : 'new-password';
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
        if (['reset','new-password','register','change-password'].includes(action)) return;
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
        document.getElementById('open-delete-managed-account').hidden = creating;
        document.getElementById('managed-account-password-hint').textContent = creating
            ? '至少 6 個字元。建立後可使用此密碼登入。'
            : '留空會保留原密碼。儲存新密碼後，該帳號需要重新登入。';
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
            if (response.status === 403) throw new Error('需要以管理者帳號登入。');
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

    manageAccountsButton.addEventListener('click', () => {
        setAccountMenu(false);
        manageAccountsDialog.showModal();
        void loadManagedAccounts(1);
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
    accountDialog.addEventListener('close', () => hidePasswords(accountForm));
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
            await changeAccount(action, fields);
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
                showAccountMode('login');
                accountStatus.textContent = '密碼已更新，請用新密碼登入。';
                accountEmail.focus();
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
        document.documentElement.toggleAttribute('data-dark', dark);
        accountTheme.setAttribute('aria-pressed', String(dark));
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
        if (account?.id !== signedIn?.id) {
            let dark = false;
            try { dark = !!account?.id && localStorage.getItem(themeKey(account)) === 'dark'; }
            catch { /* Use the default theme when storage is blocked. */ }
            applyTheme(dark);
        }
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
    for (const id of ['account-dialog','manage-accounts-dialog','managed-account-row','edit-managed-account-dialog','delete-managed-account-dialog']) {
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
