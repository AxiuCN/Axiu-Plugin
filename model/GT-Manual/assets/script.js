/* 手动打码页脚本 —— 自托管（原实现的 jquery/gt.js/script.js 都指向已 404 的 img-hut.top）
 *
 * 流程与 GT-Manual.js 的路由一一对应：
 *   GET  /GTest/register/:key  → { status, message, data: { gt, challenge } }
 *   POST /GTest/validate/:key  → 提交 geetest 结果（服务端交给 loveMys 轮询）
 * 不依赖 jQuery，只用原生 DOM。
 *
 * 页面加载即取参并初始化极验，按钮只点一次「点击验证」；
 * 验证成功后按钮改为「已验证，请回到聊天窗口」，再点它关闭当前网页。
 */
(function () {
  var box = document.getElementById('captcha')
  if (!box) return
  var key = box.getAttribute('key') || ''
  var btn = document.getElementById('btn')
  var wait = document.getElementById('wait')
  var captchaObj = null
  /** loading | ready | submitting | verified | error */
  var state = 'loading'

  function setWait (on) {
    if (!wait) return
    if (on) wait.classList.add('show')
    else wait.classList.remove('show')
  }

  function setBtn (text, enabled) {
    if (!btn) return
    btn.textContent = text
    btn.disabled = !enabled
  }

  /** 关闭当前网页；多数浏览器允许只有一个历史记录的标签页直接关闭，被拦时换一种方式再试 */
  function closePage () {
    try { window.close() } catch (e) {}
    setTimeout(function () {
      if (window.closed) return
      try { window.open('', '_self'); window.close() } catch (e) {}
    }, 100)
  }

  /** 出错：按钮恢复可点，文案说明原因 */
  function fail (text) {
    state = 'error'
    setWait(false)
    setBtn(text, true)
  }

  /** 页面加载就取参并初始化（不用等第一次点击） */
  function load () {
    state = 'loading'
    setWait(true)
    setBtn('点击验证', false)
    fetch('/GTest/register/' + key)
      .then(function (r) { return r.json() })
      .then(function (res) {
        var cfg = res && res.data
        if (!cfg || !cfg.gt || !cfg.challenge) {
          fail('验证信息已失效，请重新发起')
          return
        }
        init(cfg)
      })
      .catch(function () {
        fail('获取验证信息失败，点此重试')
      })
  }

  function init (cfg) {
    if (!window.initGeetest) {
      fail('验证组件未加载，请检查网络后刷新')
      return
    }
    window.initGeetest({
      gt: cfg.gt,
      challenge: cfg.challenge,
      offline: false,
      new_captcha: true,
      product: 'bind',
      width: '100%'
    }, function (obj) {
      captchaObj = obj
      captchaObj.appendTo('#captcha')
      captchaObj.onSuccess(function () { submit(captchaObj.getValidate()) })
      captchaObj.onError(function () { setWait(false) })
      state = 'ready'
      setWait(false)
      setBtn('点击验证', true)
    })
  }

  function submit (data) {
    state = 'submitting'
    setWait(true)
    if (btn) btn.disabled = true
    fetch('/GTest/validate/' + key, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    }).then(function (r) { return r.json() }).then(function (res) {
      if (!res || res.status !== 0) {
        fail('提交失败，点此重试')
        return
      }
      setWait(false)
      state = 'verified'
      setBtn('已验证，请回到聊天窗口', true)
    }).catch(function () {
      fail('提交失败，点此重试')
    })
  }

  if (btn) {
    btn.addEventListener('click', function () {
      if (state === 'verified') return closePage()
      if (state === 'ready' && captchaObj) return captchaObj.verify()
      if (state === 'error') return load()
    })
  }

  load()
})()
