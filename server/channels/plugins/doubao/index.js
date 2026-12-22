// 豆包工作渠道插件
//
// 清单 + create() 适配：统一 ABI 的所有方法第一个参数是 provider，
// 豆包后端只有一个 provider，签名里不需要它，在这层补上。

const PROVIDERS = { doubao: { name: '豆包工作' } }

module.exports = {
  id: 'doubao',
  name: '豆包工作',
  providers: PROVIDERS,
  checkinProviders: ['doubao'],
  create(ctx) {
    const { createDoubao } = require('./provider')
    const Doubao = createDoubao({
      dataDir: ctx.dataDir,
      logger: ctx.logger,
      credentials: ctx.credentials,
      settings: ctx.settings,
      versions: ctx.versions,
    })

    return {
      providers: Object.keys(PROVIDERS),
      listAccounts: () => Doubao.listAccounts(),
      listModels: () => Doubao.listModels(),
      complete: (provider, request, onChunk, signal) => Doubao.complete(request, onChunk, signal),
      updateAccount: (provider, uid, patch) => Doubao.updateAccount(uid, patch),
      removeAccount: (provider, uid) => Doubao.removeAccount(uid),
      refreshAccount: (provider, uid) => Doubao.refreshAccount(uid),
      startLogin: () => Doubao.startLogin(),
      pollLogin: (provider, state) => Doubao.pollLogin(provider, state),
      checkin: (provider, uid) => Doubao.checkin(uid),
      balance: (provider, uid) => Doubao.balance(uid),
      checkLogin: (provider, uid) => Doubao.checkLogin(uid),
      verify: (provider, uid) => Doubao.verify(uid),
      refresh: () => Doubao.refresh(),
      setEvents: handlers => Doubao.setEvents(handlers),
      shutdown: () => Doubao.shutdown(),
    }
  },
}
