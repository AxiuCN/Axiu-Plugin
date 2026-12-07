/* 手动打码页脚本 —— 自托管（原实现的 jquery/gt.js/script.js 都指向已 404 的 img-hut.top）
 *
 * 流程与 GT-Manual.js 的路由一一对应：
 *   GET  /GTest/register/:key  → { gt, challenge }
 *   POST /GTest/validate/:key  → 提交 geetest 结果（服务端交给 loveMys 轮询）
 * 不依赖 jQuery，只用原生 DOM。
 */
(function () {
  var box = document.getElementById('captcha')
  if (!box) return
  var key = box.getAttribute('key') || ''
  var btn = document.getElementById('btn')
  var wait = document.getElementById('wait')
  var started = false

  function setWait (on) {
    if (!wait) return
    if (on) wait.classList.add('show')
    else wait.classList.remove('show')
  }

  function submit (data) {
    setWait(true)
    fetch('/GTest/validate/' + key, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    }).then(function () {
      if (btn) { btn.disabled = true; btn.textContent = '已验证，请回到聊天窗口' }
    }).catch(function () {
      setWait(false)
      if (btn) btn.textContent = '提交失败，点此重试'
    })
  }

  function init (cfg) {
    if (!window.initGeetest) {
      if (btn) btn.textContent = '验证组件未加载，请检查网络后刷新'
      return
    }
    window.initGeetest({
      gt: cfg.gt,
      challenge: cfg.challenge,
      offline: false,
      new_captcha: true,
      product: 'bind',
      width: '100%'
    }, function (captchaObj) {
      captchaObj.appendTo('#captcha')
      captchaObj.onSuccess(function () { submit(captchaObj.getValidate()) })
      captchaObj.onError(function () { setWait(false) })
      if (btn) {
        btn.addEventListener('click', function () { captchaObj.verify() })
      }
    })
  }

  if (btn) {
    btn.addEventListener('click', function () {
      if (started) return
      started = true
      setWait(true)
      fetch('/GTest/register/' + key)
        .then(function (r) { return r.json() })
        .then(function (res) {
          setWait(false)
          var cfg = res && res.data
          if (!cfg || !cfg.gt || !cfg.challenge) {
            if (btn) btn.textContent = '验证信息已失效，请重新发起'
            return
          }
          init(cfg)
        })
        .catch(function () {
          setWait(false)
          started = false
          if (btn) btn.textContent = '获取验证信息失败，点此重试'
        })
    })
  }
})()
