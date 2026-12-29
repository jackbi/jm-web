// 访问口令门控（服务器设置 ACCESS_PASSWORD 环境变量时启用）
import { api } from './api.js';
import { h, shouldAutoFocusEditable } from './ui.js';
import { icon } from './icons.js';

/**
 * 触屏浏览器进入口令页时不自动聚焦密码框。iOS 会把程序化聚焦当作编辑
 * 会话并持续显示系统“粘贴”浮层；把初始焦点放到对话框本身，用户主动点
 * 输入框后再正常唤起键盘。桌面端仍保留直接输入口令的便利性。
 */
export function shouldAutoFocusPasswordInput(targetWindow) {
  return shouldAutoFocusEditable(targetWindow);
}

export function passwordGateInitialFocusTarget(input, overlay, targetWindow) {
  return shouldAutoFocusPasswordInput(targetWindow) ? input : overlay;
}

export function passwordGate(onSuccess) {
  const titleId = 'password-gate-title';
  const inputId = 'password-gate-input';
  const errorId = 'password-gate-error';
  const input = h('input', {
    id: inputId, class: 'input', type: 'password', placeholder: '访问口令',
    autocomplete: 'current-password', 'aria-describedby': errorId,
  });
  const btn = h('button', { class: 'btn primary block', type: 'submit' }, '验证并进入');
  const appRoot = document.getElementById('app');
  const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const appHadInert = !!(appRoot && appRoot.hasAttribute('inert'));
  const appWasInert = !!(appRoot && 'inert' in appRoot && appRoot.inert);
  let cleaned = false;
  let focusRaf = 0;

  const overlay = h('div', {
    role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, tabindex: '-1',
    style: 'position:fixed;inset:0;z-index:11200;overflow-y:auto;overscroll-behavior:contain;background:var(--bg);display:flex;justify-content:center;padding:max(20px,var(--safe-top)) max(16px,var(--safe-right)) max(20px,var(--safe-bottom)) max(16px,var(--safe-left))',
    onkeydown: (e) => {
      if (e.key !== 'Tab') return;
      const focusable = [input, btn].filter((el) => !el.disabled);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (document.activeElement === overlay || focusable.length === 1
        || (e.shiftKey && document.activeElement === first)
        || (!e.shiftKey && document.activeElement === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    },
  },
    h('form', {
      class: 'card access-card',
      onsubmit: async (e) => {
        e.preventDefault();
        if (btn.disabled) return;
        if (!input.value) { overlay.querySelector('.err').textContent = '请输入访问口令'; return; }
        btn.disabled = true; btn.textContent = '验证中…';
        try {
          await api.auth(input.value);
          input.value = '';
          cleanup(true);
          onSuccess();
        } catch (err) {
          const msg = overlay.querySelector('.err');
          msg.textContent = err.message;
        } finally {
          btn.disabled = false; btn.textContent = '验证并进入';
        }
      },
    },
      h('h2', { id: titleId }, icon('lock', 21), 'JM Web 访问验证'),
      h('label', { for: inputId }, '访问口令'), input,
      h('div', { id: errorId, class: 'err', role: 'alert', 'aria-live': 'assertive' }),
      btn,
    ),
  );

  function cleanup(restoreFocus = false) {
    if (cleaned) return;
    cleaned = true;
    if (focusRaf) cancelAnimationFrame(focusRaf);
    focusRaf = 0;
    overlay.remove();
    if (appRoot) {
      if (appHadInert) appRoot.setAttribute('inert', '');
      else appRoot.removeAttribute('inert');
      if ('inert' in appRoot) appRoot.inert = appWasInert;
    }
    // 触屏端不把焦点恢复到门禁出现前可能已被搜索页聚焦的输入框，避免
    // 验证完成后立即重新打开 iOS 编辑会话和“粘贴”菜单。
    if (restoreFocus && shouldAutoFocusEditable() && previouslyFocused && previouslyFocused.isConnected
      && typeof previouslyFocused.focus === 'function') {
      previouslyFocused.focus({ preventScroll: true });
    }
  }

  // 先隔离后台，再把模态层接入 DOM；否则对脱离文档的 input 调用 focus 不会生效。
  if (appRoot) appRoot.setAttribute('inert', '');
  document.body.appendChild(overlay);
  const initialFocusTarget = passwordGateInitialFocusTarget(input, overlay);
  initialFocusTarget.focus({ preventScroll: true });
  // 防止启动阶段已排队的页面聚焦 RAF 抢回焦点。
  focusRaf = requestAnimationFrame(() => {
    focusRaf = 0;
    if (cleaned || !overlay.isConnected || [input, btn, overlay].includes(document.activeElement)) return;
    initialFocusTarget.focus({ preventScroll: true });
  });

  return cleanup;
}
