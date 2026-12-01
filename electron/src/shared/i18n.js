// Strings of the desktop shell (native menus, the connection page, dialogs) in
// the languages of WebAiTeX. The page's language (<html lang>) drives them;
// before a page is shown, the last language or the system language is used.
'use strict';

const LANGUAGES = ['en', 'zh', 'zh-Hant', 'ja', 'fr', 'de'];

const STRINGS = {
  en: {
    about: 'About {app}', services: 'Services', hide: 'Hide {app}', hideOthers: 'Hide Others', showAll: 'Show All', quit: 'Quit {app}', exit: 'Exit',
    file: 'File', changeServer: 'Change Server Address…', closeWindow: 'Close Window',
    edit: 'Edit', undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', pasteAndMatchStyle: 'Paste and Match Style', delete: 'Delete', selectAll: 'Select All',
    view: 'View', reload: 'Reload', actualSize: 'Actual Size', zoomIn: 'Zoom In', zoomOut: 'Zoom Out', toggleFullScreen: 'Toggle Full Screen', toggleDevTools: 'Toggle Developer Tools',
    window: 'Window', minimize: 'Minimize', zoom: 'Zoom', front: 'Bring All to Front',
    help: 'Help', helpGuide: 'WebAiTeX Help', reportIssue: 'Report an Issue…', github: 'WebAiTeX on GitHub', showServerLog: 'Show Server Log',
    aboutDetail: 'Version {version}\nA PDF-first LaTeX workbench.\n© 2026 kirbyr2 · MIT License', ok: 'OK',
    aboutDesktop: 'Desktop app: {version}', aboutServer: 'Connected server: {version}', aboutServerChecking: 'Connected server: checking…', aboutServerUnavailable: 'Connected server: version not available', aboutServerNone: 'Connected server: not connected', versionMismatchTitle: 'The desktop app and the server have different versions', versionNewerDesktop: 'The desktop app is newer. Some of its features may not work until WebAiTeX on the server is updated to the same version.', versionNewerServer: 'The server is newer. Rebuild and reinstall the desktop app from the same version to use all of the server’s features.', versionDiffer: 'Update the older one so that both have the same version.', continue: 'Continue',
    connectTitle: 'Connect to a WebAiTeX server', connectIntro: 'Enter the address of the WebAiTeX server you want to use. You sign in on the server’s own page.',
    protocol: 'Protocol', host: 'Host', hostPlaceholder: 'example.org, 192.0.2.10 or 2001:db8::1', port: 'Port', address: 'Address',
    connect: 'Connect', connecting: 'Connecting to {url}…', cancel: 'Cancel', retry: 'Retry',
    httpWarning: 'HTTP connections are not encrypted. Use HTTPS unless the server is on this computer or a network you trust.',
    errHostRequired: 'Enter a host name or an IP address.', errHostInvalid: 'Enter only a host name, an IPv4 address or an IPv6 address, without protocol, port or path.', errPortInvalid: 'Enter a port from 1 to 65535.',
    errorTitle: 'Could not connect', errRefused: 'The server refused the connection. Check the port, and that WebAiTeX is running.', errNotFound: 'The host name could not be found.', errTimeout: 'The connection timed out.',
    errCertificate: 'The server’s TLS certificate is not trusted ({code}). Use a certificate from a trusted authority, or add your certificate authority to this computer’s trust store.',
    errTls: 'A secure connection could not be established ({code}). Check the protocol and the port.', errNotWebaitex: 'The server answered, but it is not a WebAiTeX server (HTTP {status}).',
    errLocalMode: 'This WebAiTeX server runs in local mode and accepts connections only from its own computer.', errOther: 'Could not connect ({code}).',
    leaveTitle: 'Leave this page?', leaveDetail: 'Changes you made may not be saved.', leave: 'Leave', stay: 'Stay',
    startFailed: 'WebAiTeX could not start', serverStopped: 'The WebAiTeX server stopped unexpectedly.', logHint: 'Log: {path}',
    trayShow: 'Show {app}', trayKeep: 'Keep Running When the Window Is Closed', backgroundTitle: '{app} is still running', backgroundBody: 'Notifications keep arriving. To quit, use Quit in the tray icon’s menu.', backgroundBodyMac: 'Notifications keep arriving. To quit, choose Quit in the menu bar icon’s menu or press Command-Q.',
    openFolder: 'Open Repository or Folder…', openEntry: 'Open Project Entry…', openSyncedFolder: 'Open Synced Folder…', openSyncedEntry: 'Open Synced Project Entry…', openRecent: 'Open Recent', noRecent: 'No Recent Projects', clearRecent: 'Clear Recent Projects', newRepo: 'New Git Repository…', createEntry: 'Create Project Entry…', pairing: 'Paired Folders…', integrationMac: 'Show “Open in {app}” in Finder', integrationWin: 'Show “Open in {app}” in File Explorer', integrationLinux: 'Show “Open in {app}” in the File Manager', openIn: 'Open in {app}', entryType: 'WebAiTeX project entry', pickFolder: 'Open a Git repository or folder', pickNewRepo: 'Choose the folder for the new repository', pickEntry: 'Open a WebAiTeX project entry', pickSyncedFolder: 'Open a synced folder', pickSyncedEntry: 'Open a synced project entry', pickPair: 'Choose the local folder that is synced with {root}', pickSave: 'Choose where to save the project entry', choose: 'Choose', open: 'Open', entryFilter: 'WebAiTeX project entries', allFiles: 'All files', integrationFailed: 'The file manager integration could not be changed', integrationDev: 'Available in the packaged app only.',
  },
  zh: {
    about: '关于 {app}', services: '服务', hide: '隐藏 {app}', hideOthers: '隐藏其他', showAll: '全部显示', quit: '退出 {app}', exit: '退出',
    file: '文件', changeServer: '更改服务器地址…', closeWindow: '关闭窗口',
    edit: '编辑', undo: '撤销', redo: '重做', cut: '剪切', copy: '复制', paste: '粘贴', pasteAndMatchStyle: '粘贴并匹配样式', delete: '删除', selectAll: '全选',
    view: '视图', reload: '重新加载', actualSize: '实际大小', zoomIn: '放大', zoomOut: '缩小', toggleFullScreen: '切换全屏', toggleDevTools: '切换开发者工具',
    window: '窗口', minimize: '最小化', zoom: '缩放', front: '全部置于顶层',
    help: '帮助', helpGuide: 'WebAiTeX 帮助', reportIssue: '报告问题…', github: 'GitHub 上的 WebAiTeX', showServerLog: '显示服务器日志',
    aboutDetail: '版本 {version}\n以 PDF 为中心的 LaTeX 工作台。\n© 2026 kirbyr2 · MIT 许可证', ok: '确定',
    aboutDesktop: '桌面应用：{version}', aboutServer: '已连接的服务器：{version}', aboutServerChecking: '已连接的服务器：正在检查…', aboutServerUnavailable: '已连接的服务器：无法获取版本', aboutServerNone: '已连接的服务器：未连接', versionMismatchTitle: '桌面应用与服务器的版本不同', versionNewerDesktop: '桌面应用较新。在服务器上的 WebAiTeX 更新到相同版本之前，它的部分功能可能无法使用。', versionNewerServer: '服务器较新。请用相同版本重新构建并安装桌面应用，以使用服务器的全部功能。', versionDiffer: '请更新较旧的一方，使两者版本相同。', continue: '继续',
    connectTitle: '连接到 WebAiTeX 服务器', connectIntro: '请输入要使用的 WebAiTeX 服务器地址。登录在服务器自己的页面上完成。',
    protocol: '协议', host: '主机', hostPlaceholder: 'example.org、192.0.2.10 或 2001:db8::1', port: '端口', address: '地址',
    connect: '连接', connecting: '正在连接 {url}…', cancel: '取消', retry: '重试',
    httpWarning: 'HTTP 连接未加密。除非服务器在本机或可信网络中，请使用 HTTPS。',
    errHostRequired: '请输入主机名或 IP 地址。', errHostInvalid: '请只输入主机名、IPv4 地址或 IPv6 地址，不要包含协议、端口或路径。', errPortInvalid: '请输入 1 到 65535 之间的端口。',
    errorTitle: '无法连接', errRefused: '服务器拒绝了连接。请检查端口，并确认 WebAiTeX 正在运行。', errNotFound: '找不到该主机名。', errTimeout: '连接超时。',
    errCertificate: '服务器的 TLS 证书不受信任（{code}）。请使用受信任机构签发的证书，或将你的证书颁发机构加入本机的信任存储。',
    errTls: '无法建立安全连接（{code}）。请检查协议和端口。', errNotWebaitex: '服务器有响应，但它不是 WebAiTeX 服务器（HTTP {status}）。',
    errLocalMode: '该 WebAiTeX 服务器运行在本地模式，只接受来自其所在计算机的连接。', errOther: '无法连接（{code}）。',
    leaveTitle: '要离开此页面吗？', leaveDetail: '你所做的更改可能不会保存。', leave: '离开', stay: '留下',
    startFailed: 'WebAiTeX 无法启动', serverStopped: 'WebAiTeX 服务器意外停止。', logHint: '日志：{path}',
    trayShow: '显示 {app}', trayKeep: '关闭窗口后继续运行', backgroundTitle: '{app} 仍在运行', backgroundBody: '通知会继续送达。要退出，请使用托盘图标菜单中的“退出”。', backgroundBodyMac: '通知会继续送达。要退出，请在菜单栏图标的菜单中选择“退出”，或按 Command-Q。',
    openFolder: '打开仓库或文件夹…', openEntry: '打开项目入口…', openSyncedFolder: '打开同步文件夹…', openSyncedEntry: '打开同步的项目入口…', openRecent: '最近打开', noRecent: '没有最近项目', clearRecent: '清除最近项目', newRepo: '新建 Git 仓库…', createEntry: '创建项目入口…', pairing: '配对文件夹…', integrationMac: '在访达中显示「使用 {app} 打开」', integrationWin: '在文件资源管理器中显示「使用 {app} 打开」', integrationLinux: '在文件管理器中显示「使用 {app} 打开」', openIn: '使用 {app} 打开', entryType: 'WebAiTeX 项目入口', pickFolder: '打开 Git 仓库或文件夹', pickNewRepo: '选择新仓库所在的文件夹', pickEntry: '打开 WebAiTeX 项目入口', pickSyncedFolder: '打开同步文件夹', pickSyncedEntry: '打开同步的项目入口', pickPair: '选择与 {root} 同步的本机文件夹', pickSave: '选择项目入口的保存位置', choose: '选择', open: '打开', entryFilter: 'WebAiTeX 项目入口', allFiles: '所有文件', integrationFailed: '无法更改文件管理器集成', integrationDev: '仅在打包后的应用中可用。',
  },
  'zh-Hant': {
    about: '關於 {app}', services: '服務', hide: '隱藏 {app}', hideOthers: '隱藏其他', showAll: '全部顯示', quit: '結束 {app}', exit: '結束',
    file: '檔案', changeServer: '變更伺服器位址…', closeWindow: '關閉視窗',
    edit: '編輯', undo: '還原', redo: '重做', cut: '剪下', copy: '拷貝', paste: '貼上', pasteAndMatchStyle: '貼上並符合樣式', delete: '刪除', selectAll: '全選',
    view: '顯示方式', reload: '重新載入', actualSize: '實際大小', zoomIn: '放大', zoomOut: '縮小', toggleFullScreen: '切換全螢幕', toggleDevTools: '切換開發者工具',
    window: '視窗', minimize: '最小化', zoom: '縮放', front: '將此程式所有視窗移至最前',
    help: '輔助說明', helpGuide: 'WebAiTeX 輔助說明', reportIssue: '回報問題…', github: 'GitHub 上的 WebAiTeX', showServerLog: '顯示伺服器記錄',
    aboutDetail: '版本 {version}\n以 PDF 為中心的 LaTeX 工作台。\n© 2026 kirbyr2 · MIT 授權', ok: '好',
    aboutDesktop: '桌面應用程式：{version}', aboutServer: '已連線的伺服器：{version}', aboutServerChecking: '已連線的伺服器：正在檢查…', aboutServerUnavailable: '已連線的伺服器：無法取得版本', aboutServerNone: '已連線的伺服器：未連線', versionMismatchTitle: '桌面應用程式與伺服器的版本不同', versionNewerDesktop: '桌面應用程式較新。在伺服器上的 WebAiTeX 更新到相同版本之前，它的部分功能可能無法使用。', versionNewerServer: '伺服器較新。請用相同版本重新建置並安裝桌面應用程式，以使用伺服器的全部功能。', versionDiffer: '請更新較舊的一方，使兩者版本相同。', continue: '繼續',
    connectTitle: '連線到 WebAiTeX 伺服器', connectIntro: '請輸入要使用的 WebAiTeX 伺服器位址。登入會在伺服器自己的頁面上完成。',
    protocol: '通訊協定', host: '主機', hostPlaceholder: 'example.org、192.0.2.10 或 2001:db8::1', port: '連接埠', address: '位址',
    connect: '連線', connecting: '正在連線到 {url}…', cancel: '取消', retry: '重試',
    httpWarning: 'HTTP 連線未加密。除非伺服器位於本機或可信任的網路，請使用 HTTPS。',
    errHostRequired: '請輸入主機名稱或 IP 位址。', errHostInvalid: '請只輸入主機名稱、IPv4 位址或 IPv6 位址，不要包含通訊協定、連接埠或路徑。', errPortInvalid: '請輸入 1 到 65535 之間的連接埠。',
    errorTitle: '無法連線', errRefused: '伺服器拒絕了連線。請檢查連接埠，並確認 WebAiTeX 正在執行。', errNotFound: '找不到此主機名稱。', errTimeout: '連線逾時。',
    errCertificate: '伺服器的 TLS 憑證不受信任（{code}）。請使用受信任機構簽發的憑證，或將你的憑證授權單位加入本機的信任存放區。',
    errTls: '無法建立安全連線（{code}）。請檢查通訊協定和連接埠。', errNotWebaitex: '伺服器有回應，但它不是 WebAiTeX 伺服器（HTTP {status}）。',
    errLocalMode: '此 WebAiTeX 伺服器以本機模式執行，只接受來自其所在電腦的連線。', errOther: '無法連線（{code}）。',
    leaveTitle: '要離開此頁面嗎？', leaveDetail: '你所做的變更可能不會儲存。', leave: '離開', stay: '留下',
    startFailed: 'WebAiTeX 無法啟動', serverStopped: 'WebAiTeX 伺服器意外停止。', logHint: '記錄：{path}',
    trayShow: '顯示 {app}', trayKeep: '關閉視窗後繼續執行', backgroundTitle: '{app} 仍在執行', backgroundBody: '通知會繼續送達。若要結束，請使用系統匣圖示選單中的「結束」。', backgroundBodyMac: '通知會繼續送達。若要結束，請在選單列圖示的選單中選擇「結束」，或按 Command-Q。',
    openFolder: '打開儲存庫或檔案夾…', openEntry: '打開專案入口…', openSyncedFolder: '打開同步檔案夾…', openSyncedEntry: '打開同步的專案入口…', openRecent: '最近使用', noRecent: '沒有最近使用的專案', clearRecent: '清除最近使用的專案', newRepo: '新增 Git 儲存庫…', createEntry: '建立專案入口…', pairing: '配對檔案夾…', integrationMac: '在 Finder 中顯示「使用 {app} 打開」', integrationWin: '在檔案總管中顯示「使用 {app} 打開」', integrationLinux: '在檔案管理員中顯示「使用 {app} 打開」', openIn: '使用 {app} 打開', entryType: 'WebAiTeX 專案入口', pickFolder: '打開 Git 儲存庫或檔案夾', pickNewRepo: '選擇新儲存庫所在的檔案夾', pickEntry: '打開 WebAiTeX 專案入口', pickSyncedFolder: '打開同步檔案夾', pickSyncedEntry: '打開同步的專案入口', pickPair: '選擇與 {root} 同步的本機檔案夾', pickSave: '選擇專案入口的儲存位置', choose: '選擇', open: '打開', entryFilter: 'WebAiTeX 專案入口', allFiles: '所有檔案', integrationFailed: '無法變更檔案管理員整合', integrationDev: '僅在封裝後的應用程式中可用。',
  },
  ja: {
    about: '{app} について', services: 'サービス', hide: '{app} を隠す', hideOthers: 'ほかを隠す', showAll: 'すべてを表示', quit: '{app} を終了', exit: '終了',
    file: 'ファイル', changeServer: 'サーバーアドレスを変更…', closeWindow: 'ウインドウを閉じる',
    edit: '編集', undo: '取り消す', redo: 'やり直す', cut: 'カット', copy: 'コピー', paste: 'ペースト', pasteAndMatchStyle: 'ペーストしてスタイルを合わせる', delete: '削除', selectAll: 'すべてを選択',
    view: '表示', reload: '再読み込み', actualSize: '実際のサイズ', zoomIn: '拡大', zoomOut: '縮小', toggleFullScreen: 'フルスクリーンを切り替える', toggleDevTools: 'デベロッパーツールを切り替える',
    window: 'ウインドウ', minimize: '最小化', zoom: '拡大/縮小', front: 'すべてを手前に移動',
    help: 'ヘルプ', helpGuide: 'WebAiTeX ヘルプ', reportIssue: '問題を報告…', github: 'GitHub の WebAiTeX', showServerLog: 'サーバーログを表示',
    aboutDetail: 'バージョン {version}\nPDF を中心とした LaTeX ワークベンチ。\n© 2026 kirbyr2 · MIT ライセンス', ok: 'OK',
    aboutDesktop: 'デスクトップアプリ: {version}', aboutServer: '接続中のサーバー: {version}', aboutServerChecking: '接続中のサーバー: 確認中…', aboutServerUnavailable: '接続中のサーバー: バージョンを取得できません', aboutServerNone: '接続中のサーバー: 未接続', versionMismatchTitle: 'デスクトップアプリとサーバーのバージョンが異なります', versionNewerDesktop: 'デスクトップアプリの方が新しいバージョンです。サーバーの WebAiTeX を同じバージョンに更新するまで、一部の機能が動作しない場合があります。', versionNewerServer: 'サーバーの方が新しいバージョンです。サーバーのすべての機能を使うには、同じバージョンからデスクトップアプリをビルドし直してインストールしてください。', versionDiffer: '古い方を更新して、両方を同じバージョンにしてください。', continue: '続ける',
    connectTitle: 'WebAiTeX サーバーに接続', connectIntro: '使用する WebAiTeX サーバーのアドレスを入力してください。サインインはサーバー側のページで行います。',
    protocol: 'プロトコル', host: 'ホスト', hostPlaceholder: 'example.org、192.0.2.10、2001:db8::1 など', port: 'ポート', address: 'アドレス',
    connect: '接続', connecting: '{url} に接続しています…', cancel: 'キャンセル', retry: '再試行',
    httpWarning: 'HTTP 接続は暗号化されません。サーバーがこのコンピューターや信頼できるネットワーク上にある場合を除き、HTTPS を使用してください。',
    errHostRequired: 'ホスト名または IP アドレスを入力してください。', errHostInvalid: 'プロトコル、ポート、パスを含めずに、ホスト名、IPv4 アドレス、IPv6 アドレスのいずれかだけを入力してください。', errPortInvalid: '1〜65535 のポートを入力してください。',
    errorTitle: '接続できません', errRefused: 'サーバーが接続を拒否しました。ポートと、WebAiTeX が動作していることを確認してください。', errNotFound: 'ホスト名が見つかりません。', errTimeout: '接続がタイムアウトしました。',
    errCertificate: 'サーバーの TLS 証明書は信頼されていません（{code}）。信頼された認証局の証明書を使用するか、お使いの認証局をこのコンピューターの信頼ストアに追加してください。',
    errTls: '安全な接続を確立できませんでした（{code}）。プロトコルとポートを確認してください。', errNotWebaitex: 'サーバーは応答しましたが、WebAiTeX サーバーではありません（HTTP {status}）。',
    errLocalMode: 'この WebAiTeX サーバーはローカルモードで動作しており、同じコンピューターからの接続のみを受け付けます。', errOther: '接続できませんでした（{code}）。',
    leaveTitle: 'このページを離れますか？', leaveDetail: '行った変更が保存されない可能性があります。', leave: '離れる', stay: 'とどまる',
    startFailed: 'WebAiTeX を起動できませんでした', serverStopped: 'WebAiTeX サーバーが予期せず停止しました。', logHint: 'ログ：{path}',
    trayShow: '{app} を表示', trayKeep: 'ウインドウを閉じても実行を続ける', backgroundTitle: '{app} は実行中です', backgroundBody: '通知は引き続き届きます。終了するには、トレイアイコンのメニューから「終了」を選んでください。', backgroundBodyMac: '通知は引き続き届きます。終了するには、メニューバーアイコンのメニューから「終了」を選ぶか、Command-Q を押してください。',
    openFolder: 'リポジトリまたはフォルダを開く…', openEntry: 'プロジェクトエントリを開く…', openSyncedFolder: '同期フォルダを開く…', openSyncedEntry: '同期されたプロジェクトエントリを開く…', openRecent: '最近使った項目', noRecent: '最近使ったプロジェクトはありません', clearRecent: '最近使ったプロジェクトを消去', newRepo: '新規 Git リポジトリ…', createEntry: 'プロジェクトエントリを作成…', pairing: 'ペアリングしたフォルダ…', integrationMac: 'Finder に「{app} で開く」を表示', integrationWin: 'エクスプローラーに「{app} で開く」を表示', integrationLinux: 'ファイルマネージャーに「{app} で開く」を表示', openIn: '{app} で開く', entryType: 'WebAiTeX プロジェクトエントリ', pickFolder: 'Git リポジトリまたはフォルダを開く', pickNewRepo: '新しいリポジトリのフォルダを選択', pickEntry: 'WebAiTeX プロジェクトエントリを開く', pickSyncedFolder: '同期フォルダを開く', pickSyncedEntry: '同期されたプロジェクトエントリを開く', pickPair: '{root} と同期しているこのコンピューターのフォルダを選択', pickSave: 'プロジェクトエントリの保存先を選択', choose: '選択', open: '開く', entryFilter: 'WebAiTeX プロジェクトエントリ', allFiles: 'すべてのファイル', integrationFailed: 'ファイルマネージャーとの連携を変更できませんでした', integrationDev: 'パッケージ化したアプリでのみ使用できます。',
  },
  fr: {
    about: 'À propos de {app}', services: 'Services', hide: 'Masquer {app}', hideOthers: 'Masquer les autres', showAll: 'Tout afficher', quit: 'Quitter {app}', exit: 'Quitter',
    file: 'Fichier', changeServer: 'Modifier l’adresse du serveur…', closeWindow: 'Fermer la fenêtre',
    edit: 'Édition', undo: 'Annuler', redo: 'Rétablir', cut: 'Couper', copy: 'Copier', paste: 'Coller', pasteAndMatchStyle: 'Coller et adapter le style', delete: 'Supprimer', selectAll: 'Tout sélectionner',
    view: 'Présentation', reload: 'Recharger', actualSize: 'Taille réelle', zoomIn: 'Zoom avant', zoomOut: 'Zoom arrière', toggleFullScreen: 'Basculer en plein écran', toggleDevTools: 'Outils de développement',
    window: 'Fenêtre', minimize: 'Réduire', zoom: 'Zoom', front: 'Tout ramener au premier plan',
    help: 'Aide', helpGuide: 'Aide de WebAiTeX', reportIssue: 'Signaler un problème…', github: 'WebAiTeX sur GitHub', showServerLog: 'Afficher le journal du serveur',
    aboutDetail: 'Version {version}\nUn atelier LaTeX centré sur le PDF.\n© 2026 kirbyr2 · Licence MIT', ok: 'OK',
    aboutDesktop: 'Application de bureau : {version}', aboutServer: 'Serveur connecté : {version}', aboutServerChecking: 'Serveur connecté : vérification…', aboutServerUnavailable: 'Serveur connecté : version indisponible', aboutServerNone: 'Serveur connecté : non connecté', versionMismatchTitle: 'L’application de bureau et le serveur n’ont pas la même version', versionNewerDesktop: 'L’application de bureau est plus récente. Certaines de ses fonctions peuvent ne pas marcher tant que WebAiTeX n’est pas mis à jour à la même version sur le serveur.', versionNewerServer: 'Le serveur est plus récent. Recompilez et réinstallez l’application de bureau à partir de la même version pour profiter de toutes les fonctions du serveur.', versionDiffer: 'Mettez à jour le plus ancien des deux pour qu’ils aient la même version.', continue: 'Continuer',
    connectTitle: 'Se connecter à un serveur WebAiTeX', connectIntro: 'Saisissez l’adresse du serveur WebAiTeX à utiliser. La connexion se fait sur la page du serveur.',
    protocol: 'Protocole', host: 'Hôte', hostPlaceholder: 'example.org, 192.0.2.10 ou 2001:db8::1', port: 'Port', address: 'Adresse',
    connect: 'Se connecter', connecting: 'Connexion à {url}…', cancel: 'Annuler', retry: 'Réessayer',
    httpWarning: 'Les connexions HTTP ne sont pas chiffrées. Utilisez HTTPS, sauf si le serveur se trouve sur cet ordinateur ou sur un réseau de confiance.',
    errHostRequired: 'Saisissez un nom d’hôte ou une adresse IP.', errHostInvalid: 'Saisissez uniquement un nom d’hôte, une adresse IPv4 ou une adresse IPv6, sans protocole, port ni chemin.', errPortInvalid: 'Saisissez un port compris entre 1 et 65535.',
    errorTitle: 'Connexion impossible', errRefused: 'Le serveur a refusé la connexion. Vérifiez le port et que WebAiTeX est en cours d’exécution.', errNotFound: 'Le nom d’hôte est introuvable.', errTimeout: 'Le délai de connexion a expiré.',
    errCertificate: 'Le certificat TLS du serveur n’est pas reconnu ({code}). Utilisez un certificat d’une autorité reconnue, ou ajoutez votre autorité de certification au magasin de confiance de cet ordinateur.',
    errTls: 'Impossible d’établir une connexion sécurisée ({code}). Vérifiez le protocole et le port.', errNotWebaitex: 'Le serveur a répondu, mais ce n’est pas un serveur WebAiTeX (HTTP {status}).',
    errLocalMode: 'Ce serveur WebAiTeX fonctionne en mode local et n’accepte que les connexions de son propre ordinateur.', errOther: 'Connexion impossible ({code}).',
    leaveTitle: 'Quitter cette page ?', leaveDetail: 'Les modifications que vous avez apportées ne seront peut-être pas enregistrées.', leave: 'Quitter', stay: 'Rester',
    startFailed: 'WebAiTeX n’a pas pu démarrer', serverStopped: 'Le serveur WebAiTeX s’est arrêté de manière inattendue.', logHint: 'Journal : {path}',
    trayShow: 'Afficher {app}', trayKeep: 'Continuer après la fermeture de la fenêtre', backgroundTitle: '{app} est toujours en cours d’exécution', backgroundBody: 'Les notifications continuent d’arriver. Pour quitter, utilisez Quitter dans le menu de l’icône de la zone de notification.', backgroundBodyMac: 'Les notifications continuent d’arriver. Pour quitter, choisissez Quitter dans le menu de l’icône de la barre des menus ou appuyez sur Commande-Q.',
    openFolder: 'Ouvrir un dépôt ou un dossier…', openEntry: 'Ouvrir une entrée de projet…', openSyncedFolder: 'Ouvrir un dossier synchronisé…', openSyncedEntry: 'Ouvrir une entrée de projet synchronisée…', openRecent: 'Ouvrir l’élément récent', noRecent: 'Aucun projet récent', clearRecent: 'Effacer les projets récents', newRepo: 'Nouveau dépôt Git…', createEntry: 'Créer une entrée de projet…', pairing: 'Dossiers associés…', integrationMac: 'Afficher « Ouvrir dans {app} » dans le Finder', integrationWin: 'Afficher « Ouvrir dans {app} » dans l’Explorateur de fichiers', integrationLinux: 'Afficher « Ouvrir dans {app} » dans le gestionnaire de fichiers', openIn: 'Ouvrir dans {app}', entryType: 'Entrée de projet WebAiTeX', pickFolder: 'Ouvrir un dépôt Git ou un dossier', pickNewRepo: 'Choisissez le dossier du nouveau dépôt', pickEntry: 'Ouvrir une entrée de projet WebAiTeX', pickSyncedFolder: 'Ouvrir un dossier synchronisé', pickSyncedEntry: 'Ouvrir une entrée de projet synchronisée', pickPair: 'Choisissez le dossier local synchronisé avec {root}', pickSave: 'Choisissez où enregistrer l’entrée de projet', choose: 'Choisir', open: 'Ouvrir', entryFilter: 'Entrées de projet WebAiTeX', allFiles: 'Tous les fichiers', integrationFailed: 'L’intégration au gestionnaire de fichiers n’a pas pu être modifiée', integrationDev: 'Disponible uniquement dans l’application empaquetée.',
  },
  de: {
    about: 'Über {app}', services: 'Dienste', hide: '{app} ausblenden', hideOthers: 'Andere ausblenden', showAll: 'Alle einblenden', quit: '{app} beenden', exit: 'Beenden',
    file: 'Datei', changeServer: 'Serveradresse ändern …', closeWindow: 'Fenster schließen',
    edit: 'Bearbeiten', undo: 'Widerrufen', redo: 'Wiederholen', cut: 'Ausschneiden', copy: 'Kopieren', paste: 'Einsetzen', pasteAndMatchStyle: 'Einsetzen und Stil anpassen', delete: 'Löschen', selectAll: 'Alles auswählen',
    view: 'Darstellung', reload: 'Neu laden', actualSize: 'Originalgröße', zoomIn: 'Vergrößern', zoomOut: 'Verkleinern', toggleFullScreen: 'Vollbild ein/aus', toggleDevTools: 'Entwicklerwerkzeuge ein/aus',
    window: 'Fenster', minimize: 'Minimieren', zoom: 'Zoomen', front: 'Alle nach vorne bringen',
    help: 'Hilfe', helpGuide: 'WebAiTeX-Hilfe', reportIssue: 'Problem melden …', github: 'WebAiTeX auf GitHub', showServerLog: 'Serverprotokoll anzeigen',
    aboutDetail: 'Version {version}\nEine PDF-zentrierte LaTeX-Werkbank.\n© 2026 kirbyr2 · MIT-Lizenz', ok: 'OK',
    aboutDesktop: 'Desktop-App: {version}', aboutServer: 'Verbundener Server: {version}', aboutServerChecking: 'Verbundener Server: wird geprüft …', aboutServerUnavailable: 'Verbundener Server: Version nicht verfügbar', aboutServerNone: 'Verbundener Server: nicht verbunden', versionMismatchTitle: 'Desktop-App und Server haben verschiedene Versionen', versionNewerDesktop: 'Die Desktop-App ist neuer. Einige ihrer Funktionen arbeiten möglicherweise erst, wenn WebAiTeX auf dem Server auf dieselbe Version aktualisiert ist.', versionNewerServer: 'Der Server ist neuer. Erstellen und installieren Sie die Desktop-App aus derselben Version neu, um alle Funktionen des Servers zu nutzen.', versionDiffer: 'Aktualisieren Sie die ältere Komponente, damit beide dieselbe Version haben.', continue: 'Weiter',
    connectTitle: 'Mit einem WebAiTeX-Server verbinden', connectIntro: 'Geben Sie die Adresse des WebAiTeX-Servers ein, den Sie verwenden möchten. Die Anmeldung erfolgt auf der Seite des Servers.',
    protocol: 'Protokoll', host: 'Host', hostPlaceholder: 'example.org, 192.0.2.10 oder 2001:db8::1', port: 'Port', address: 'Adresse',
    connect: 'Verbinden', connecting: 'Verbindung mit {url} wird hergestellt …', cancel: 'Abbrechen', retry: 'Erneut versuchen',
    httpWarning: 'HTTP-Verbindungen sind nicht verschlüsselt. Verwenden Sie HTTPS, außer der Server läuft auf diesem Computer oder in einem vertrauenswürdigen Netzwerk.',
    errHostRequired: 'Geben Sie einen Hostnamen oder eine IP-Adresse ein.', errHostInvalid: 'Geben Sie nur einen Hostnamen, eine IPv4- oder eine IPv6-Adresse ein, ohne Protokoll, Port oder Pfad.', errPortInvalid: 'Geben Sie einen Port von 1 bis 65535 ein.',
    errorTitle: 'Verbindung nicht möglich', errRefused: 'Der Server hat die Verbindung abgelehnt. Prüfen Sie den Port und ob WebAiTeX läuft.', errNotFound: 'Der Hostname wurde nicht gefunden.', errTimeout: 'Zeitüberschreitung bei der Verbindung.',
    errCertificate: 'Dem TLS-Zertifikat des Servers wird nicht vertraut ({code}). Verwenden Sie ein Zertifikat einer vertrauenswürdigen Stelle, oder fügen Sie Ihre Zertifizierungsstelle dem Vertrauensspeicher dieses Computers hinzu.',
    errTls: 'Es konnte keine sichere Verbindung hergestellt werden ({code}). Prüfen Sie Protokoll und Port.', errNotWebaitex: 'Der Server hat geantwortet, ist aber kein WebAiTeX-Server (HTTP {status}).',
    errLocalMode: 'Dieser WebAiTeX-Server läuft im lokalen Modus und nimmt nur Verbindungen von seinem eigenen Computer an.', errOther: 'Verbindung nicht möglich ({code}).',
    leaveTitle: 'Diese Seite verlassen?', leaveDetail: 'Ihre Änderungen werden möglicherweise nicht gespeichert.', leave: 'Verlassen', stay: 'Bleiben',
    startFailed: 'WebAiTeX konnte nicht starten', serverStopped: 'Der WebAiTeX-Server wurde unerwartet beendet.', logHint: 'Protokoll: {path}',
    trayShow: '{app} anzeigen', trayKeep: 'Nach dem Schließen des Fensters weiterlaufen', backgroundTitle: '{app} läuft weiter', backgroundBody: 'Mitteilungen kommen weiterhin an. Zum Beenden „Beenden“ im Menü des Infobereichssymbols wählen.', backgroundBodyMac: 'Mitteilungen kommen weiterhin an. Zum Beenden „Beenden“ im Menü des Menüleistensymbols wählen oder Befehlstaste-Q drücken.',
    openFolder: 'Repository oder Ordner öffnen …', openEntry: 'Projekteintrag öffnen …', openSyncedFolder: 'Synchronisierten Ordner öffnen …', openSyncedEntry: 'Synchronisierten Projekteintrag öffnen …', openRecent: 'Zuletzt verwendet', noRecent: 'Keine zuletzt verwendeten Projekte', clearRecent: 'Zuletzt verwendete Projekte löschen', newRepo: 'Neues Git-Repository …', createEntry: 'Projekteintrag erstellen …', pairing: 'Gekoppelte Ordner …', integrationMac: '„In {app} öffnen“ im Finder anzeigen', integrationWin: '„In {app} öffnen“ im Datei-Explorer anzeigen', integrationLinux: '„In {app} öffnen“ im Dateimanager anzeigen', openIn: 'In {app} öffnen', entryType: 'WebAiTeX-Projekteintrag', pickFolder: 'Git-Repository oder Ordner öffnen', pickNewRepo: 'Ordner für das neue Repository wählen', pickEntry: 'WebAiTeX-Projekteintrag öffnen', pickSyncedFolder: 'Synchronisierten Ordner öffnen', pickSyncedEntry: 'Synchronisierten Projekteintrag öffnen', pickPair: 'Lokalen Ordner wählen, der mit {root} synchronisiert wird', pickSave: 'Speicherort des Projekteintrags wählen', choose: 'Wählen', open: 'Öffnen', entryFilter: 'WebAiTeX-Projekteinträge', allFiles: 'Alle Dateien', integrationFailed: 'Die Dateimanager-Integration konnte nicht geändert werden', integrationDev: 'Nur in der gepackten App verfügbar.',
  },
};

/** A supported language code for a WebAiTeX or system locale tag, or null. */
function normalizeLanguage(tag) {
  if (typeof tag !== 'string' || !tag.trim()) return null;
  const s = tag.trim().replace(/_/g, '-').toLowerCase();
  if (s === 'zh-hant' || /^zh-(hant|tw|hk|mo)\b/.test(s)) return 'zh-Hant';
  if (s.startsWith('zh')) return 'zh';
  const base = s.split('-')[0];
  return ['en', 'ja', 'fr', 'de'].includes(base) ? base : null;
}

/** The first supported language among preferred locale tags (default English). */
function pickLanguage(tags) {
  for (const tag of tags || []) {
    const lang = normalizeLanguage(tag);
    if (lang) return lang;
  }
  return 'en';
}

function translate(lang, key, vars = {}) {
  const table = STRINGS[LANGUAGES.includes(lang) ? lang : 'en'];
  const s = table[key] !== undefined ? table[key] : STRINGS.en[key];
  if (s === undefined) return key;
  return s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
}

module.exports = { LANGUAGES, STRINGS, normalizeLanguage, pickLanguage, translate };
