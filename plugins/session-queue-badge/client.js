/**
 * Client half of dsh-session-queue-badge.
 *
 * Reads the Session list inbox projection for each sidebar row and shows how
 * many messages are waiting in the next-turn queue. No Host route, polling, or
 * Session binding: the list summary projection is live-updated by the global
 * Session Control stream.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-queue-badge',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'session-queue-badge';

    const DICT = {
      zh: {
        queuedOne: '排队等待 1 条消息',
        queuedMany: '排队等待 {n} 条消息',
        batchHint: '· 下一轮合并处理',
        quoteAction: '引用整条消息',
      },
      en: {
        queuedOne: '1 message waiting in queue',
        queuedMany: '{n} messages waiting in queue',
        batchHint: '· merged next turn',
        quoteAction: 'Quote entire message',
      },
    };

    const CSS = `
.sqb-badge{display:inline-flex;flex:none;align-items:center;justify-content:center;box-sizing:border-box;min-width:18px;height:18px;padding:0 5px;border-radius:999px;corner-shape:round;font-size:11px;font-weight:600;line-height:16px;font-variant-numeric:tabular-nums;white-space:nowrap;color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 70%,var(--dsw-alias-label-primary));background:var(--dsw-alias-state-business-tertiary);}
.sqb-hover{display:flex;align-items:center;gap:6px;min-width:0;color:var(--dsw-alias-hovercard-label-secondary);font-size:12px;line-height:16px;}
.sqb-hover-dot{flex:none;width:6px;height:6px;border-radius:50%;corner-shape:round;background:currentColor;}
.sqb-hover-hint{font-size:11px;white-space:nowrap;color:var(--dsw-alias-hovercard-label-secondary);}
.sqb-action{display:inline-flex;flex:none;align-items:center;justify-content:center;width:calc(28px + var(--dsh-content-font-delta, 0px));height:calc(28px + var(--dsh-content-font-delta, 0px));padding:6px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;}
.sqb-action svg{flex:none;width:calc(16px + var(--dsh-content-font-delta, 0px));height:calc(16px + var(--dsh-content-font-delta, 0px));}
@media (hover:hover){.sqb-action:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);}}
.sqb-action:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px;}
.sqb-action[data-quote-state="done"]{color:var(--dsw-alias-state-business-primary);}
`;

    /** Count Host-confirmed messages waiting for a later turn. */
    function queuedCount(inbox) {
      if (inbox === null || typeof inbox !== 'object') return 0;
      const rows = inbox['next-turn'];
      return Array.isArray(rows) ? rows.length : 0;
    }

    /** Keep the visible number compact while exact counts stay in labels. */
    function formatCount(count) {
      return count > 99 ? '99+' : String(count);
    }

    function queuedLabel(t, count) {
      return count === 1 ? t('queuedOne') : t('queuedMany', { n: count });
    }

    function countFromState(state, sessionId) {
      const summary = state && state.byId ? state.byId[sessionId] : undefined;
      const values = summary && summary.projectionValues;
      return queuedCount(values ? values.inbox : undefined);
    }

    /** Text from durable user content blocks. */
    function userContentText(content) {
      if (!Array.isArray(content)) return '';
      const parts = [];
      for (const block of content) {
        if (block && (block.type === 'text' || block.kind === 'text') && typeof block.text === 'string') {
          parts.push(block.text);
        }
      }
      return parts.join('\n').trim();
    }

    /** Visible prose from assistant blocks, matching the built-in copy action. */
    function assistantBlocksText(blocks) {
      if (!Array.isArray(blocks)) return '';
      const parts = [];
      for (const block of blocks) {
        if (block && (block.kind === 'text' || block.type === 'text') && typeof block.text === 'string') {
          parts.push(block.text);
        }
      }
      return parts.join('').trim();
    }

    /** Resolve the full visible text of one durable message from the Chat snapshot. */
    function messageText(snapshot, messageId) {
      if (!snapshot || !snapshot.nodes || typeof snapshot.nodes.values !== 'function' || typeof messageId !== 'string') return '';
      for (const node of snapshot.nodes.values()) {
        const data = node && node.data;
        if (!data) continue;
        if ((node.kind === 'user' || node.kind === 'steering') && data.messageId === messageId) {
          return userContentText(data.content);
        }
        if (node.kind === 'assistant-step' && data.finalNode && data.finalNode.messageId === messageId) {
          const text = assistantBlocksText(data.blocks) || assistantBlocksText(data.finalNode.blocks);
          if (text) return text;
        }
        if (node.kind === 'turn-tail' && data.closing && data.closing.finalNode && data.closing.finalNode.messageId === messageId) {
          const text = assistantBlocksText(data.closing.blocks) || assistantBlocksText(data.closing.finalNode.blocks);
          if (text) return text;
        }
        if (data.messageId === messageId) {
          if (Array.isArray(data.content)) return userContentText(data.content);
          if (Array.isArray(data.blocks)) return assistantBlocksText(data.blocks);
        }
      }
      return '';
    }

    function QuoteGlyph() {
      return h('svg', {
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      }, h('path', {
        d: 'M2.2 11.2V8.6C2.2 5.7 3.84 3.6 6.6 2.4l.55 1.3C5.2 4.5 4.3 5.6 4.2 7h2v4.2H2.2Zm7 0V8.6c0-2.9 1.64-5 4.4-6.2l.55 1.3C12.2 4.5 11.3 5.6 11.2 7h2v4.2H9.2Z',
        fill: 'currentColor',
      }));
    }

    /** Per-message action that quotes the whole durable message into the composer. */
    function MessageQuoteAction(props) {
      const text = props.useChat((snapshot) => messageText(snapshot, props.messageId));
      if (!text) return null;
      const label = props.t('quoteAction');
      return h('button', {
        type: 'button',
        className: 'sqb-action',
        'aria-label': label,
        title: label,
        'data-message-quote': '',
        onClick(event) {
          if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
          const input = props.inputActions;
          const ok = Boolean(input && typeof input.insertQuote === 'function' && input.insertQuote(text));
          if (event && event.currentTarget && event.currentTarget.dataset) {
            event.currentTarget.dataset.quoteState = ok ? 'done' : 'blocked';
          }
        },
      }, h(QuoteGlyph));
    }

    /** Row-trailing badge after the time label (sidebar.session.row.trailing). */
    function QueueBadge(props) {
      const count = props.useSessions((state) => countFromState(state, props.sessionId));
      if (!(count > 0)) return null;
      const label = queuedLabel(props.t, count);
      return h('span', {
        className: 'sqb-badge',
        role: 'img',
        'aria-label': label,
        title: label,
        'data-session-queue-badge': String(count),
      }, formatCount(count));
    }

    /** Hover-card line that keeps the count visible while the row icons hide. */
    function QueueHover(props) {
      const count = props.useSessions((state) => countFromState(state, props.sessionId));
      if (!(count > 0)) return null;
      return h(React.Fragment, null,
        h('div', {
          className: 'sqb-hover',
          'data-session-queue-hover': String(count),
        },
          h('span', { className: 'sqb-hover-dot', 'aria-hidden': 'true' }),
          h('span', null, queuedLabel(props.t, count)),
          h('span', { className: 'sqb-hover-hint' }, props.t('batchHint')),
        ),
      );
    }

    function installStyles() {
      const style = document.createElement('style');
      style.id = 'session-queue-badge-styles';
      style.textContent = CSS;
      document.head.appendChild(style);
      return () => {
        if (typeof style.remove === 'function') style.remove();
        else if (style.parentNode) style.parentNode.removeChild(style);
      };
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'session-queue-badge: locale');
        ctx.effect(() => installStyles(), 'session-queue-badge: styles');
        ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
          name: 'sidebar.session.row.trailing',
          id: 'queue-badge',
          order: 20,
          locale: NS,
        }, QueueBadge));
        ctx.slots.inject('sidebar.session.row.hover', () => ctx.slots.register({
          name: 'sidebar.session.row.hover',
          id: 'queue-badge',
          order: 30,
          locale: NS,
        }, QueueHover));
        ctx.slots.inject('conversation.chat.user-actions', () => ctx.slots.register({
          name: 'conversation.chat.user-actions',
          id: 'message-quote',
          order: 5,
          locale: NS,
        }, MessageQuoteAction));
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'message-quote',
          order: 5,
          locale: NS,
        }, MessageQuoteAction));
      },
    };
  },
});
