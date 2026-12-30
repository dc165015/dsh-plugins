/**
 * Client half of dsh-topic-card: a root-level in-page dialog for approval
 * cards published by the Host topic_card tool.
 */
window.__ModuleLoader__.load({
  id: 'dsh-topic-card',
  factory(require) {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;
    const NS = 'topic-card';
    const POLL_TIMEOUT_MS = 15000;
    const SUBMIT_TIMEOUT_MS = 12000;
    const SUBMIT_MODE_KEY = 'dsh.topic-card.submit-mode';

    const DICT = {
      zh: {
        title: '选题卡 · 待签批',
        proposer: '出题者',
        matter: '所需批签事项',
        background: '来龙去脉',
        options: '选项',
        attachments: '附件',
        attachmentOpenHint: '点击在卡内预览（再点一次收起）',
        previewClose: '收起预览',
        previewLoading: '加载中…',
        previewFailed: '附件加载失败（{code}）',
        previewUnsupported: '此类型无法在卡内预览，可下载后在本地打开',
        download: '下载',
        textTruncated: '…（内容过长，只显示前 200000 字）',
        recommended: '推荐',
        note: '补充说明（可选）',
        notePlaceholder: '可在这里写下你的选择理由或其它要求',
        submit: '提交签批结果',
        submitting: '提交中…',
        countdown: '剩余',
        timeoutHint: '未在 {minutes} 分钟内选择，超时后将请 sec 转告',
        expired: '已超时',
        queued: '还有 {n} 张待处理',
        invalidOption: '请先选择一个选项',
        submitFailed: '提交失败，请重试',
        submitTimeout: '提交超时，请重试',
        submitFailedDetail: '提交失败（{code}），请重试',
        dismiss: '关闭（不作答）',
        dismissHint: '关闭表示不作答；出题者会收到「已关闭」的提示',
        expiredNotice: '这张卡已超时或已被处理',
      },
      en: {
        title: 'Approval card · awaiting sign-off',
        proposer: 'From',
        matter: 'Approval requested',
        background: 'Context',
        options: 'Options',
        attachments: 'Attachments',
        attachmentOpenHint: 'Click to preview inside the card (click again to close)',
        previewClose: 'Close preview',
        previewLoading: 'Loading…',
        previewFailed: 'Failed to load attachment ({code})',
        previewUnsupported: 'This type cannot be previewed here; download it and open locally',
        download: 'Download',
        textTruncated: '… (truncated; only the first 200000 characters are shown)',
        recommended: 'Recommended',
        note: 'Note (optional)',
        notePlaceholder: 'Why you chose this, or any other instruction',
        submit: 'Submit decision',
        submitting: 'Submitting…',
        countdown: 'Time left',
        timeoutHint: 'No choice within {minutes} min; sec will be asked to relay after timeout',
        expired: 'Expired',
        queued: '{n} more card(s) waiting',
        invalidOption: 'Choose an option first',
        submitFailed: 'Submit failed; please try again',
        submitTimeout: 'Submit timed out; please try again',
        submitFailedDetail: 'Submit failed ({code}); please try again',
        dismiss: 'Close (no answer)',
        dismissHint: 'Closing means no answer; the requester will be told the card was closed',
        expiredNotice: 'This card has expired or was already handled',
      },
    };

    const CSS = [
      '.tc-layer{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 70%,transparent);}',
      '.tc-dialog{display:flex;flex-direction:column;gap:14px;width:min(700px,100%);max-height:calc(100vh - 48px);overflow:auto;box-sizing:border-box;padding:20px 22px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;line-height:1.55;}',
      '.tc-dialog:focus{outline:none;}',
      '.tc-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;}',
      '.tc-kicker{font-size:12px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-state-business-primary);}',
      '.tc-proposer{font-size:12px;color:var(--dsw-alias-label-secondary);}',
      '.tc-timer{margin-left:auto;font-size:12px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);white-space:nowrap;}',
      '.tc-timer[data-expired]{color:var(--dsw-alias-state-error-primary);}',
      '.tc-title{margin:0;font-size:18px;line-height:1.4;font-weight:600;}',
      '.tc-section{display:flex;flex-direction:column;gap:6px;}',
      '.tc-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-tertiary);}',
      '.tc-background{white-space:pre-wrap;overflow-wrap:anywhere;max-height:min(40vh,360px);min-height:48px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;box-sizing:border-box;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-base);}',
      '.tc-attachments{display:flex;flex-direction:column;gap:6px;}',
      '.tc-attachment{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;padding:7px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;text-align:left;cursor:pointer;}',
      '.tc-attachment:hover{border-color:var(--dsw-alias-state-business-primary);}',
      '.tc-attachment.is-active{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 1px var(--dsw-alias-state-business-primary);}',
      '.tc-attachment-name{font-weight:500;overflow-wrap:anywhere;}',
      '.tc-attachment-meta{font-size:11px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;font-variant-numeric:tabular-nums;}',
      '.tc-attachment-note{flex:1 1 240px;min-width:0;font-size:12px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;}',
      '.tc-preview{display:flex;flex-direction:column;gap:6px;margin-top:4px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-base);}',
      '.tc-preview-head{display:flex;align-items:center;gap:8px;min-width:0;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);}',
      '.tc-preview-close{margin-left:auto;height:26px;padding:0 10px;font-size:12px;}',
      '.tc-preview-body{max-height:min(46vh,420px);overflow:auto;overscroll-behavior:contain;}',
      '.tc-preview-body img{display:block;max-width:100%;height:auto;}',
      '.tc-preview-body iframe{width:100%;height:min(46vh,420px);border:0;background:#fff;}',
      '.tc-preview-body pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.5;}',
      '.tc-preview-link{color:var(--dsw-alias-state-business-primary);font-weight:600;}',
      '.tc-options{display:flex;flex-direction:column;gap:8px;}',
      '.tc-option{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-base);cursor:pointer;}',
      '.tc-option.is-selected{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 1px var(--dsw-alias-state-business-primary);}',
      '.tc-option input{margin-top:3px;accent-color:var(--dsw-alias-state-business-primary);}',
      '.tc-option-body{display:flex;flex-direction:column;gap:3px;min-width:0;}',
      '.tc-option-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-weight:500;}',
      '.tc-badge{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:999px;font-size:11px;font-weight:600;line-height:18px;color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-state-business-tertiary);}',
      '.tc-desc{font-size:12px;color:var(--dsw-alias-label-secondary);}',
      '.tc-note{display:flex;flex-direction:column;gap:6px;}',
      '.tc-note textarea{box-sizing:border-box;width:100%;resize:vertical;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;line-height:1.5;}',
      '.tc-error{font-size:12px;color:var(--dsw-alias-state-error-primary);}',
      '.tc-actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap;}',
      '.tc-hint{flex:1 1 240px;font-size:12px;color:var(--dsw-alias-label-tertiary);}',
      '.tc-submit{display:inline-flex;align-items:center;justify-content:center;height:34px;padding:0 16px;border:1px solid var(--dsw-alias-state-business-primary);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary);font-family:inherit;font-size:13px;font-weight:600;cursor:pointer;}',
      '.tc-submit:hover:not(:disabled){background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-bg-layer-2);}',
      '.tc-submit:disabled{opacity:.5;cursor:default;}',
      '.tc-dismiss{display:inline-flex;align-items:center;justify-content:center;height:34px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:13px;cursor:pointer;}',
      '.tc-dismiss:hover:not(:disabled){color:var(--dsw-alias-label-primary);}',
      '.tc-dismiss:disabled{opacity:.5;cursor:default;}',
      '.tc-submit:focus-visible,.tc-dismiss:focus-visible,.tc-attachment:focus-visible,.tc-option:focus-within{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px;}',
    ].join('\n');

    function installStyles() {
      const style = document.createElement('style');
      style.id = 'topic-card-styles';
      style.textContent = CSS;
      document.head.appendChild(style);
      return () => {
        if (typeof style.remove === 'function') style.remove();
        else if (style.parentNode) style.parentNode.removeChild(style);
      };
    }

    function readSubmitMode() {
      try { return window.localStorage.getItem(SUBMIT_MODE_KEY) === 'GET' ? 'GET' : 'POST'; } catch { return 'POST'; }
    }

    function rememberSubmitMode(mode) {
      try { window.localStorage.setItem(SUBMIT_MODE_KEY, mode === 'GET' ? 'GET' : 'POST'); } catch {}
    }

    async function callCard(pathname, method, body, timeoutMs) {
      try {
        let res;
        if (method === 'POST') {
          res = await fetch(pathname, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(timeoutMs),
          });
        } else {
          const query = Object.keys(body || {})
            .filter((key) => body[key] !== undefined && body[key] !== null && body[key] !== '')
            .map((key) => encodeURIComponent(key) + '=' + encodeURIComponent(String(body[key])))
            .join('&');
          res = await fetch(pathname + (query ? '?' + query : ''), { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
        }
        let payload = null;
        try { payload = await res.json(); } catch {}
        return { status: res.status, ok: res.ok && !!(payload && payload.ok), code: payload && payload.error ? String(payload.error) : '', payload };
      } catch (error) {
        const nm = error && error.name;
        return { status: 0, ok: false, code: nm === 'TimeoutError' || nm === 'AbortError' ? 'timeout' : 'network', payload: null };
      }
    }

    function formatBytes(size) {
      const n = Number(size);
      if (!Number.isFinite(n) || n < 0) return '';
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
      return (n / 1024 / 1024 / 1024).toFixed(1) + ' GB';
    }

    function clock(seconds) {
      const safe = Math.max(0, Math.ceil(seconds));
      const mm = String(Math.floor(safe / 60)).padStart(2, '0');
      const ss = String(safe % 60).padStart(2, '0');
      return mm + ':' + ss;
    }

    function TopicCardOverlay(props) {
      const t = props.t;
      const [cards, setCards] = React.useState([]);
      const [selected, setSelected] = React.useState('');
      const [custom, setCustom] = React.useState('');
      const [preview, setPreview] = React.useState(null);
      const [error, setError] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [now, setNow] = React.useState(() => Date.now());
      const alive = React.useRef(true);
      const dialogRef = React.useRef(null);
      const active = cards.length > 0 ? cards[0] : null;
      const activeId = active ? active.id : '';

      const refresh = React.useCallback(async () => {
        try {
          const res = await fetch('/api/topic-card/pending', { cache: 'no-store', signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
          if (!res.ok) return;
          const data = await res.json();
          if (alive.current && data && data.ok && Array.isArray(data.cards)) setCards(data.cards);
        } catch {}
      }, []);

      React.useEffect(() => () => { alive.current = false; }, []);
      React.useEffect(() => {
        const POLL_MS = 500;
        let disposed = false;
        let timer = null;
        let inFlight = false;
        const run = () => {
          timer = null;
          if (disposed || inFlight) return;
          inFlight = true;
          const settle = () => {
            inFlight = false;
            if (!disposed) timer = setTimeout(run, POLL_MS);
          };
          Promise.resolve(refresh()).then(settle, settle);
        };
        const wake = () => {
          if (disposed || inFlight) return;
          if (timer !== null) clearTimeout(timer);
          timer = setTimeout(run, 0);
        };
        timer = setTimeout(run, 0);
        document.addEventListener('visibilitychange', wake);
        window.addEventListener('focus', wake);
        window.addEventListener('pageshow', wake);
        return () => {
          disposed = true;
          if (timer !== null) clearTimeout(timer);
          document.removeEventListener('visibilitychange', wake);
          window.removeEventListener('focus', wake);
          window.removeEventListener('pageshow', wake);
        };
      }, [refresh]);
      React.useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 500);
        return () => clearInterval(id);
      }, []);
      React.useEffect(() => () => {
        if (preview && preview.url) { try { URL.revokeObjectURL(preview.url); } catch {} }
      }, [preview && preview.url]);
      React.useEffect(() => {
        if (!active) { setSelected(''); setCustom(''); setError(''); setPreview(null); return; }
        const recommended = active.options.find((option) => option.recommended) || active.options[0];
        setSelected(recommended ? recommended.label : '');
        setCustom('');
        setError('');
        setPreview(null);
      }, [activeId]);
      React.useEffect(() => {
        if (activeId && dialogRef.current && typeof dialogRef.current.focus === 'function') dialogRef.current.focus();
      }, [activeId]);

      if (!active) return null;

      const remaining = Math.max(0, active.deadlineAt - now);
      const expired = remaining <= 0;
      const minutes = active.timeoutSeconds >= 60 && active.timeoutSeconds % 60 === 0
        ? String(active.timeoutSeconds / 60)
        : String(Math.max(1, Math.round(active.timeoutSeconds / 60)));

      async function submit() {
        if (busy) return;
        if (!selected) { setError(t('invalidOption')); return; }
        setBusy(true);
        setError('');
        const body = { id: active.id, selected, custom: custom.trim() };
        try {
          let used = readSubmitMode();
          let out = await callCard('/api/topic-card/respond', used, body, SUBMIT_TIMEOUT_MS);
          if (!out.ok && out.code !== 'expired-or-answered' && out.code !== 'invalid-option') {
            used = used === 'POST' ? 'GET' : 'POST';
            out = await callCard('/api/topic-card/respond', used, body, SUBMIT_TIMEOUT_MS);
          }
          if (out.ok) { rememberSubmitMode(used); await refresh(); return; }
          if (out.code === 'expired-or-answered') { setError(t('expiredNotice')); await refresh(); return; }
          if (out.code === 'invalid-option') { setError(t('invalidOption')); return; }
          if (out.code === 'timeout') { setError(t('submitTimeout')); return; }
          setError(t('submitFailedDetail', { code: out.code || ('HTTP ' + out.status) }));
        } finally {
          if (alive.current) setBusy(false);
        }
      }

      async function dismiss() {
        if (busy) return;
        setBusy(true);
        setError('');
        const body = { id: active.id };
        try {
          let out = await callCard('/api/topic-card/dismiss', 'POST', body, SUBMIT_TIMEOUT_MS);
          if (!out.ok && out.code !== 'expired-or-answered') out = await callCard('/api/topic-card/dismiss', 'GET', body, SUBMIT_TIMEOUT_MS);
          if (out.ok || out.code === 'expired-or-answered') { await refresh(); return; }
          if (out.code === 'timeout') { setError(t('submitTimeout')); return; }
          setError(t('submitFailedDetail', { code: out.code || ('HTTP ' + out.status) }));
        } finally {
          if (alive.current) setBusy(false);
        }
      }

      const options = Array.isArray(active.options) ? active.options : [];
      const attachments = Array.isArray(active.attachments) ? active.attachments : [];

      function closePreview() { setPreview(null); }

      async function openAttachment(item) {
        if (preview && preview.index === item.index) { closePreview(); return; }
        const base = { index: item.index, name: item.name, kind: item.kind };
        setPreview({ ...base, state: 'loading' });
        let res;
        try {
          res = await fetch('/api/topic-card/attachment?card=' + encodeURIComponent(active.id) + '&index=' + encodeURIComponent(String(item.index)), {
            cache: 'no-store', signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
          });
        } catch (error) {
          const nm = error && error.name;
          setPreview({ ...base, state: 'error', code: nm === 'TimeoutError' || nm === 'AbortError' ? 'timeout' : 'network' });
          return;
        }
        if (!res.ok) {
          let code = 'HTTP ' + res.status;
          try { const payload = await res.json(); if (payload && payload.error) code = String(payload.error); } catch {}
          setPreview({ ...base, state: 'error', code });
          return;
        }
        let blob;
        try { blob = await res.blob(); } catch { setPreview({ ...base, state: 'error', code: 'network' }); return; }
        if (item.kind === 'text') {
          let text = '';
          try { text = await blob.text(); } catch { setPreview({ ...base, state: 'error', code: 'network' }); return; }
          const truncated = text.length > 200000;
          setPreview({ ...base, state: 'ready', text: truncated ? text.slice(0, 200000) : text, truncated });
          return;
        }
        let url = '';
        try { url = URL.createObjectURL(blob); } catch { url = ''; }
        if (!url) { setPreview({ ...base, state: 'error', code: 'blob-failed' }); return; }
        setPreview({ ...base, state: 'ready', url });
      }

      const previewBox = preview
        ? h('div', { className: 'tc-preview', 'data-topic-card-preview': String(preview.index) },
            h('div', { className: 'tc-preview-head' },
              h('span', null, preview.name),
              h('button', { type: 'button', className: 'tc-dismiss tc-preview-close', onClick: closePreview }, t('previewClose')),
            ),
            preview.state === 'loading' ? h('div', { className: 'tc-desc' }, t('previewLoading'))
            : preview.state === 'error' ? h('div', { className: 'tc-error', role: 'alert' }, t('previewFailed', { code: preview.code }))
            : preview.kind === 'image' ? h('div', { className: 'tc-preview-body' }, h('img', { src: preview.url, alt: preview.name }))
            : preview.kind === 'pdf' ? h('div', { className: 'tc-preview-body' }, h('iframe', { src: preview.url, title: preview.name }))
            : preview.kind === 'text' ? h('div', { className: 'tc-preview-body' }, h('pre', null, preview.text + (preview.truncated ? '\n' + t('textTruncated') : '')))
            : h('div', { className: 'tc-preview-body' },
                h('div', { className: 'tc-desc' }, t('previewUnsupported')),
                h('a', { className: 'tc-preview-link', href: preview.url, download: preview.name }, t('download')),
              ),
          )
        : null;
      return ReactDOM.createPortal(h('div', { className: 'tc-layer', 'data-topic-card-layer': '' },
        h('div', {
          className: 'tc-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'tc-title',
          tabIndex: -1,
          ref: dialogRef,
          'data-topic-card-id': active.id,
        },
          h('div', { className: 'tc-head' },
            h('span', { className: 'tc-kicker' }, t('title')),
            h('span', { className: 'tc-proposer' }, t('proposer') + ': ' + active.proposer),
            cards.length > 1 ? h('span', { className: 'tc-proposer' }, t('queued', { n: cards.length - 1 })) : null,
            h('span', {
              className: 'tc-timer',
              'data-expired': expired ? '' : undefined,
            }, t('countdown') + ' ' + (expired ? t('expired') : clock(remaining / 1000))),
          ),
          h('h2', { id: 'tc-title', className: 'tc-title' }, active.matter),
          h('div', { className: 'tc-section' },
            h('div', { className: 'tc-label' }, t('background')),
            h('div', { className: 'tc-background' }, active.background),
          ),
          attachments.length > 0 ? h('div', { className: 'tc-section' },
            h('div', { className: 'tc-label' }, t('attachments') + ' · ' + attachments.length),
            h('div', { className: 'tc-attachments' },
              attachments.map((item) => h('button', {
                key: String(item.index),
                type: 'button',
                className: 'tc-attachment' + (preview && preview.index === item.index ? ' is-active' : ''),
                title: item.note || item.path || item.name,
                'aria-pressed': preview && preview.index === item.index ? 'true' : 'false',
                'aria-label': item.name + ' — ' + t('attachmentOpenHint'),
                onClick: () => { openAttachment(item); },
              },
                h('span', { className: 'tc-attachment-name' }, item.name),
                h('span', { className: 'tc-attachment-meta' }, formatBytes(item.size)),
                item.note ? h('span', { className: 'tc-attachment-note' }, item.note) : null,
              )),
            ),
            previewBox,
          ) : null,
          h('div', { className: 'tc-section' },
            h('div', { className: 'tc-label' }, t('options')),
            h('div', { className: 'tc-options', role: 'radiogroup', 'aria-label': t('options') },
              options.map((option) => h('label', {
                key: option.label,
                className: 'tc-option' + (selected === option.label ? ' is-selected' : ''),
                'data-selected': selected === option.label ? '' : undefined,
              },
                h('input', {
                  type: 'radio',
                  name: 'topic-card-option',
                  value: option.label,
                  checked: selected === option.label,
                  onChange: () => { setSelected(option.label); setError(''); },
                }),
                h('div', { className: 'tc-option-body' },
                  h('div', { className: 'tc-option-head' },
                    h('span', null, option.label),
                    option.recommended ? h('span', { className: 'tc-badge' }, t('recommended')) : null,
                  ),
                  option.description ? h('div', { className: 'tc-desc' }, option.description) : null,
                ),
              )),
            ),
          ),
          h('label', { className: 'tc-note' },
            h('span', { className: 'tc-label' }, t('note')),
            h('textarea', {
              rows: 2,
              maxLength: 1500,
              value: custom,
              placeholder: t('notePlaceholder'),
              onChange: (event) => setCustom(event.target.value),
            }),
          ),
          error ? h('div', { className: 'tc-error', role: 'alert' }, error) : null,
          h('div', { className: 'tc-actions' },
            h('span', { className: 'tc-hint' }, t('timeoutHint', { minutes })),
            h('button', {
              type: 'button',
              className: 'tc-dismiss',
              disabled: busy,
              title: t('dismissHint'),
              'aria-label': t('dismissHint'),
              onClick: dismiss,
            }, t('dismiss')),
            h('button', {
              type: 'button',
              className: 'tc-submit',
              disabled: busy || !selected || expired,
              onClick: submit,
            }, busy ? t('submitting') : t('submit')),
          ),
        ),
      ), document.body);
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'topic-card: locale');
        ctx.effect(() => installStyles(), 'topic-card: styles');
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'topic-card',
          order: 80,
          locale: NS,
        }, TopicCardOverlay));
      },
    };
  },
});
