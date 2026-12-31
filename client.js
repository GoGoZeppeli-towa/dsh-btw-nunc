/**
 * dsh-btw-nunc client — an optional "btw" side-question dialog.
 *
 * The dock entry is a small 旁问 button. Clicking it opens a dialog above the
 * dock with a question box and the latest answer. The button can be turned
 * off on the plugin's settings page. `/btw` itself is always available in the
 * composer.
 *
 * The dialog is portalled into this plugin's own shell.overlay entry, the
 * layer the Host keeps above every column, and stops short of the right edge
 * so the desktop pet's corner stays clear.
 */
window.__ModuleLoader__.load({
  id: 'dsh-btw-nunc',
  factory(require) {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;

    // The npm package name, which is also the module id, the Host plugin
    // entry id behind the settings form, and the bundle's settings page key.
    const PACKAGE_NAME = 'dsh-btw-nunc';
    const BTW_LABEL = '旁问';
    const ASKING_TEXT = '正在看主任务…';
    const REQUEST_FAILED_PREFIX = '旁问请求失败：';
    const FALLBACK_ERROR_TEXT = '旁问请求失败';
    const UNKNOWN_COMMAND_TEXT = '未知命令 /btw';
    const TIMEOUT_TEXT = '旁问超过 60 秒没有返回，已取消';
    const REQUEST_TIMEOUT_MS = 60000;
    const DIALOG_GAP = 6;
    const DIALOG_MARGIN = 16;
    // The desktop pet sits in the bottom-right corner, about 200px wide with
    // its speech bubble. The dialog's right edge stays clear of that corner.
    const DIALOG_RIGHT = 220;
    const SHOW_BUTTON_LABEL = '在输入框右下角显示「旁问」按钮';
    const SHOW_BUTTON_HINT = '关掉后只能用 /btw';
    const SAVE_FAILED_TEXT = '保存失败，设置未改变。';
    const SETTING_LOCKED_TEXT = '当前无法在这里修改此设置。';
    const SETTING_LOADING_TEXT = '正在读取设置…';
    const COMMAND_VIEW_FALLBACK_QUESTION = '进度';
    const COMMAND_VIEW_EMPTY_TEXT = '（没有内容）';
    const FOLD_LABEL = '收起';
    const UNFOLD_LABEL = '展开';
    const FOLD_STORAGE_PREFIX = 'dsh-btw-nunc:folded:';

    const triggerStyle = {
      height: '22px',
      boxSizing: 'border-box',
      padding: '0 8px',
      border: 'none',
      borderRadius: 'var(--dsw-radius-xs)',
      background: 'none',
      color: 'var(--dsw-alias-label-secondary)',
      cursor: 'pointer',
      fontSize: '12px',
      fontFamily: 'inherit',
      lineHeight: '22px',
    };

    const dialogStyle = {
      position: 'fixed',
      zIndex: 1100,
      right: DIALOG_RIGHT + 'px',
      boxSizing: 'border-box',
      width: 'min(420px, calc(100vw - ' + (DIALOG_RIGHT + DIALOG_MARGIN) + 'px))',
      maxHeight: 'min(50vh, 420px)',
      overflowY: 'auto',
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
      padding: '10px 12px',
      borderRadius: 'var(--dsw-radius-sm)',
      border: '1px solid var(--dsw-alias-border-l2)',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-primary)',
      fontSize: '12px',
      lineHeight: 1.6,
    };

    const dialogHeaderStyle = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      color: 'var(--dsw-alias-label-secondary)',
    };

    const collapseButtonStyle = {
      padding: 0,
      border: 'none',
      background: 'none',
      color: 'var(--dsw-alias-label-secondary)',
      cursor: 'pointer',
      fontSize: '12px',
      fontFamily: 'inherit',
    };

    const settingsRowStyle = {
      display: 'flex',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: '8px',
      color: 'var(--dsw-alias-label-secondary)',
    };

    const settingLabelStyle = {
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      color: 'var(--dsw-alias-label-primary)',
    };

    const checkboxStyle = {
      margin: 0,
      accentColor: 'var(--dsw-alias-button-primary-fill)',
    };

    const hintStyle = {
      color: 'var(--dsw-alias-label-tertiary)',
    };

    const errorStyle = {
      color: 'var(--dsw-alias-state-error-primary)',
    };

    const questionRowStyle = {
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
    };

    const inputStyle = {
      flex: 1,
      minWidth: 0,
      height: '22px',
      boxSizing: 'border-box',
      padding: '0 6px',
      borderRadius: 'var(--dsw-radius-xs)',
      border: '1px solid var(--dsw-alias-border-l4)',
      background: 'var(--dsw-alias-bg-base)',
      color: 'var(--dsw-alias-label-primary)',
      fontSize: '12px',
      lineHeight: '20px',
    };

    const buttonStyle = {
      height: '22px',
      boxSizing: 'border-box',
      padding: '0 10px',
      borderRadius: 'var(--dsw-radius-xs)',
      border: 'none',
      background: 'var(--dsw-alias-button-primary-fill)',
      color: 'var(--dsw-alias-label-primary-foreground)',
      cursor: 'pointer',
      fontSize: '12px',
      lineHeight: '22px',
    };

    const disabledButtonStyle = {
      ...buttonStyle,
      opacity: 0.5,
      cursor: 'default',
    };

    const answerStyle = {
      whiteSpace: 'pre-wrap',
      overflowWrap: 'anywhere',
    };

    const commandCardStyle = {
      background: 'var(--dsw-alias-bg-layer-1)',
      border: '1px solid var(--dsw-alias-border-l2)',
      borderRadius: 'var(--dsw-radius-sm)',
      padding: '8px 12px',
      fontSize: '13px',
      lineHeight: 1.6,
      color: 'var(--dsw-alias-label-primary)',
      overflowWrap: 'anywhere',
      whiteSpace: 'normal',
    };

    const commandHeaderStyle = {
      display: 'flex',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: '8px',
      marginBottom: '4px',
      color: 'var(--dsw-alias-label-secondary)',
      fontSize: '12px',
    };

    const commandHeaderFoldedStyle = {
      ...commandHeaderStyle,
      marginBottom: 0,
    };

    const commandQuestionStyle = {
      minWidth: 0,
    };

    const foldButtonStyle = {
      ...collapseButtonStyle,
      flexShrink: 0,
    };

    const commandQuestionLabelStyle = {
      fontWeight: 600,
    };

    const commandAnswerStyle = {
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
      color: 'var(--dsw-alias-label-primary)',
      overflowWrap: 'anywhere',
      whiteSpace: 'normal',
    };

    const commandAnswerErrorStyle = {
      color: 'var(--dsw-alias-state-error-primary)',
    };

    const commandParagraphStyle = {
      margin: 0,
    };

    const commandListStyle = {
      margin: 0,
      paddingLeft: '18px',
    };

    const commandRunningStyle = {
      color: 'var(--dsw-alias-label-tertiary)',
    };

    return {
      inject: ['slots', 'remote', 'remote:commands'],
      apply(ctx) {
        function requestFailureText(error) {
          if (error && typeof error === 'object' && typeof error.message === 'string' && error.message !== '') {
            return REQUEST_FAILED_PREFIX + error.message;
          }
          return REQUEST_FAILED_PREFIX + String(error);
        }

        /** Turn one `/btw` command envelope into the answer text the dialog renders. */
        function readResult(result) {
          if (!result || typeof result !== 'object') return { kind: 'error', text: FALLBACK_ERROR_TEXT };
          if (result.ok === false) {
            return { kind: 'error', text: result.error == null ? FALLBACK_ERROR_TEXT : requestFailureText(result.error) };
          }
          if (result.value === undefined) return { kind: 'error', text: UNKNOWN_COMMAND_TEXT };

          const outcome = result.value.result;
          if (outcome && typeof outcome === 'object' && outcome.kind === 'success') {
            return { kind: 'ok', text: outcome.text == null ? '' : String(outcome.text) };
          }
          if (outcome && typeof outcome === 'object' && outcome.kind === 'error') {
            return { kind: 'error', text: outcome.text == null ? FALLBACK_ERROR_TEXT : String(outcome.text) };
          }
          return { kind: 'error', text: FALLBACK_ERROR_TEXT };
        }

        function clockText() {
          const now = new Date();
          const pad = (value) => String(value).padStart(2, '0');
          return pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
        }

        // The settings service is looked up on the first render, not in apply:
        // every client plugin has started by then.
        let form;
        function getForm() {
          if (form === undefined) {
            const forms = typeof ctx.get === 'function' ? ctx.get('configForms') : undefined;
            form = forms ? forms.get(PACKAGE_NAME) : null;
          }
          return form;
        }
        const subscribeForm = (listener) => (form ? form.subscribe(listener) : () => {});
        const getFormSnapshot = () => (form ? form.getSnapshot() : null);

        // BtwDialogHost is the overlay entry: a bare element for the dialog to
        // live in. It mounts and unmounts independently of the dock entry, so
        // the dock entry watches it instead of reading it once.
        let dialogHost = null;
        const hostListeners = new Set();
        const subscribeHost = (listener) => {
          hostListeners.add(listener);
          return () => hostListeners.delete(listener);
        };
        const getHost = () => dialogHost;

        function BtwDialogHost() {
          return h('div', {
            ref(node) {
              dialogHost = node;
              for (const listener of [...hostListeners]) listener();
            },
          });
        }

        function BtwDockEntry({ useSession, sessionId }) {
          const running = useSession((s) => s.running);
          getForm();
          const snapshot = React.useSyncExternalStore(subscribeForm, getFormSnapshot);
          const host = React.useSyncExternalStore(subscribeHost, getHost);
          const [question, setQuestion] = React.useState('');
          const [phase, setPhase] = React.useState('idle');
          const [answer, setAnswer] = React.useState(null);
          const [open, setOpen] = React.useState(false);
          const [bottom, setBottom] = React.useState(null);
          const tokenRef = React.useRef(0);
          const controllerRef = React.useRef(null);
          const abortReasonRef = React.useRef(null);
          const triggerRef = React.useRef(null);
          const inputRef = React.useRef(null);
          const dialogRef = React.useRef(null);
          const focusOnOpenRef = React.useRef(false);
          const returnFocusRef = React.useRef(null);

          const asking = phase === 'asking';
          const hidden = snapshot !== null && snapshot.status === 'ready' && snapshot.value?.showButton === false;

          React.useLayoutEffect(() => {
            if (!open) return undefined;

            const place = () => {
              const trigger = triggerRef.current;
              if (!trigger) return;
              setBottom(window.innerHeight - trigger.getBoundingClientRect().top + DIALOG_GAP);
            };

            place();
            window.addEventListener('resize', place);
            return () => window.removeEventListener('resize', place);
          }, [open]);

          // Opening by hand puts the cursor in the question box.
          React.useEffect(() => {
            if (!open || bottom === null || !focusOnOpenRef.current) return;
            focusOnOpenRef.current = false;
            const input = inputRef.current;
            if (input !== null) input.focus();
          }, [open, bottom]);

          React.useEffect(() => {
            if (!open) return undefined;

            const onKeyDown = (event) => {
              if (event.key === 'Escape') collapse();
            };
            const onMouseDown = (event) => {
              const trigger = triggerRef.current;
              const dialog = dialogRef.current;
              if (trigger && trigger.contains(event.target)) return;
              if (dialog && dialog.contains(event.target)) return;
              collapse();
            };

            document.addEventListener('keydown', onKeyDown);
            document.addEventListener('mousedown', onMouseDown);
            return () => {
              document.removeEventListener('keydown', onKeyDown);
              document.removeEventListener('mousedown', onMouseDown);
            };
          }, [open]);

          function collapse() {
            tokenRef.current += 1;
            setOpen(false);
            setBottom(null);

            const dialog = dialogRef.current;
            const next = returnFocusRef.current || triggerRef.current;
            returnFocusRef.current = null;
            if (dialog !== null && next !== null && dialog.contains(document.activeElement)) next.focus();
          }

          function openByUser() {
            const opener = document.activeElement;
            returnFocusRef.current = opener && opener !== document.body ? opener : null;
            focusOnOpenRef.current = true;
            setOpen(true);
          }

          function cancel() {
            const controller = controllerRef.current;
            if (controller === null || controller.signal.aborted) return;
            abortReasonRef.current = 'user';
            controller.abort();
          }

          async function submit() {
            const query = question.trim();
            if (query === '' || asking || controllerRef.current !== null) return;

            const input = inputRef.current;
            const hadFocus = input !== null && document.activeElement === input;
            const controller = new AbortController();
            tokenRef.current += 1;
            const requestId = tokenRef.current;
            controllerRef.current = controller;
            abortReasonRef.current = null;
            setPhase('asking');

            const timeout = setTimeout(() => {
              if (controller.signal.aborted) return;
              abortReasonRef.current = 'timeout';
              controller.abort();
            }, REQUEST_TIMEOUT_MS);

            let result;
            let rejected = false;
            let failure;
            try {
              result = await ctx.remote.commands.execute(sessionId, '/btw ' + query, [], controller.signal);
            } catch (error) {
              rejected = true;
              failure = error;
            }

            clearTimeout(timeout);
            if (controllerRef.current === controller) controllerRef.current = null;

            const finish = () => {
              setPhase('idle');
              if (!hadFocus) return;
              window.requestAnimationFrame(() => {
                const next = inputRef.current;
                if (next !== null && document.activeElement === document.body) next.focus();
              });
            };

            // The dialog was closed while the request was in flight: drop it.
            if (requestId !== tokenRef.current) {
              finish();
              return;
            }

            if (controller.signal.aborted) {
              if (abortReasonRef.current === 'timeout') {
                setAnswer({ kind: 'info', text: TIMEOUT_TEXT, at: clockText() });
              }
              finish();
              return;
            }

            const settled = rejected ? { kind: 'error', text: requestFailureText(failure) } : readResult(result);
            if (settled.kind === 'ok') setQuestion('');
            setAnswer({ kind: settled.kind, text: settled.text, at: clockText() });
            finish();
          }

          function onKeyDown(event) {
            if (event.key !== 'Enter') return;
            if (event.nativeEvent && event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (asking) return;
            void submit();
          }

          const canSubmit = question.trim() !== '' && !asking;
          const showAnswer = asking || answer !== null;
          const answerText = asking ? ASKING_TEXT : answer === null ? '' : answer.text;
          const answerColor = asking || (answer !== null && answer.kind === 'info')
            ? 'var(--dsw-alias-label-secondary)'
            : answer !== null && answer.kind === 'error'
              ? 'var(--dsw-alias-state-error-primary)'
              : 'var(--dsw-alias-label-primary)';

          if (hidden) return null;

          const dialog = open && bottom !== null && host !== null
            ? ReactDOM.createPortal(
                h(
                  'div',
                  {
                    ref: dialogRef,
                    role: 'dialog',
                    'aria-label': BTW_LABEL,
                    style: { ...dialogStyle, bottom: bottom + 'px' },
                  },
                  h(
                    'div',
                    { style: dialogHeaderStyle },
                    h('span', null, answer === null ? BTW_LABEL : BTW_LABEL + ' · 截至 ' + answer.at),
                    h('button', { type: 'button', style: collapseButtonStyle, onClick: collapse }, '收起')
                  ),
                  h(
                    'div',
                    { style: questionRowStyle },
                    h('input', {
                      ref: inputRef,
                      type: 'text',
                      value: question,
                      placeholder: '想知道主任务做到哪了？',
                      'aria-label': '问问主任务',
                      disabled: asking,
                      style: inputStyle,
                      onChange: (event) => setQuestion(event.target.value),
                      onKeyDown,
                    }),
                    h(
                      'button',
                      {
                        type: 'button',
                        disabled: asking ? false : !canSubmit,
                        style: asking || canSubmit ? buttonStyle : disabledButtonStyle,
                        onClick: asking ? cancel : () => { void submit(); },
                      },
                      asking ? '取消' : '问'
                    )
                  ),
                  showAnswer && h(
                    'div',
                    { style: { ...answerStyle, color: answerColor }, 'aria-live': 'polite' },
                    answerText
                  )
                ),
                host
              )
            : null;

          return h(
            React.Fragment,
            null,
            h(
              'button',
              {
                ref: triggerRef,
                type: 'button',
                style: triggerStyle,
                'aria-haspopup': 'dialog',
                'aria-expanded': open,
                onClick: () => { if (open) collapse(); else openByUser(); },
              },
              BTW_LABEL
            ),
            dialog
          );
        }

        /** The plugin's settings page: one switch for the dock button. */
        function BtwSettings({ view }) {
          getForm();
          const snapshot = React.useSyncExternalStore(subscribeForm, getFormSnapshot);
          const [saving, setSaving] = React.useState(false);
          const [saveFailed, setSaveFailed] = React.useState(false);

          if (view !== 'page') return null;

          const status = snapshot === null ? undefined : snapshot.status;
          const ready = status === 'ready';
          const editable = ready && snapshot.writable === true;
          const checked = !ready || snapshot.value?.showButton !== false;

          async function toggle() {
            if (form === null || !editable || saving) return;
            setSaving(true);
            setSaveFailed(false);
            let saved = false;
            try {
              saved = await form.set('showButton', !checked);
            } catch {
              saved = false;
            }
            setSaving(false);
            if (!saved) setSaveFailed(true);
          }

          let hint = '';
          if (saveFailed) hint = SAVE_FAILED_TEXT;
          else if (form === null || status === 'unavailable' || (ready && !editable)) hint = SETTING_LOCKED_TEXT;
          else if (!ready) hint = SETTING_LOADING_TEXT;

          return h(
            'div',
            { style: settingsRowStyle },
            h(
              'label',
              { style: settingLabelStyle },
              h('input', {
                type: 'checkbox',
                role: 'switch',
                'aria-checked': checked,
                checked,
                disabled: !editable || saving,
                style: checkboxStyle,
                onChange: () => { void toggle(); },
              }),
              SHOW_BUTTON_LABEL
            ),
            h('span', { style: hintStyle }, SHOW_BUTTON_HINT),
            hint !== '' && h('span', { style: saveFailed ? errorStyle : hintStyle }, hint)
          );
        }

        /** Split `**bold**` runs in one line of the answer into text and strong nodes. */
        function commandInline(text, keyPrefix) {
          const nodes = [];
          const bold = /\*\*([^*]+)\*\*/g;
          let last = 0;
          let match;
          while ((match = bold.exec(text)) !== null) {
            if (match.index > last) nodes.push(text.slice(last, match.index));
            nodes.push(h('strong', { key: keyPrefix + match.index }, match[1]));
            last = bold.lastIndex;
          }
          if (last < text.length) nodes.push(text.slice(last));
          return nodes;
        }

        /** Render one blank-line-separated paragraph: `- ` lines are list items. */
        function commandParagraph(block, blockKey) {
          const lines = block.split('\n');
          const children = [];
          let i = 0;
          while (i < lines.length) {
            if (lines[i].startsWith('- ')) {
              const items = [];
              while (i < lines.length && lines[i].startsWith('- ')) {
                const itemKey = blockKey + '-li-' + i;
                items.push(h('li', { key: itemKey }, commandInline(lines[i].slice(2), itemKey + '-')));
                i += 1;
              }
              children.push(h('ul', { key: 'list-' + i, style: commandListStyle }, items));
              continue;
            }
            if (i > 0 && !lines[i - 1].startsWith('- ')) children.push(h('br', { key: 'br-' + i }));
            children.push(...commandInline(lines[i], blockKey + '-line-' + i + '-'));
            i += 1;
          }
          return h('p', { key: blockKey, style: commandParagraphStyle }, children);
        }

        /**
         * The storage key for one card's fold state, or null when the card has
         * no id to key on. The fold is kept in the tab's sessionStorage so a
         * card the Host remounts (session switch, hot reload) comes back folded.
         */
        function foldKeyOf(sessionId, node) {
          const commandId = typeof node.commandId === 'string' ? node.commandId : '';
          if (commandId === '') return null;
          return FOLD_STORAGE_PREFIX + (typeof sessionId === 'string' ? sessionId + ':' : '') + commandId;
        }

        function readFolded(key) {
          if (key === null) return false;
          try {
            return window.sessionStorage.getItem(key) === '1';
          } catch {
            return false;
          }
        }

        function writeFolded(key, folded) {
          if (key === null) return;
          try {
            if (folded) window.sessionStorage.setItem(key, '1');
            else window.sessionStorage.removeItem(key);
          } catch {
            // Without storage the fold lasts only while the card stays mounted.
          }
        }

        function BtwCommandCard({ node, sessionId }) {
          const data = node && typeof node === 'object' ? node : {};
          const outcome = data.outcome;
          const foldKey = foldKeyOf(sessionId, data);
          const [folded, setFolded] = React.useState(() => readFolded(foldKey));

          function toggleFold() {
            const next = !folded;
            writeFolded(foldKey, next);
            setFolded(next);
          }

          if (outcome === null) {
            return h(
              'div',
              { role: 'group', 'aria-label': BTW_LABEL, 'aria-live': 'polite', style: commandRunningStyle },
              ASKING_TEXT
            );
          }

          const outcomeData = outcome && typeof outcome === 'object' ? outcome : {};
          const answerText = typeof outcomeData.text === 'string' && outcomeData.text.trim() !== ''
            ? outcomeData.text
            : COMMAND_VIEW_EMPTY_TEXT;
          const error = outcomeData.kind === 'error';

          const args = data.args == null ? '' : String(data.args).trim();
          const question = args !== '' ? args : COMMAND_VIEW_FALLBACK_QUESTION;

          const blocks = answerText
            .replace(/\r\n?/g, '\n')
            .trim()
            .split(/\n[ \t]*\n+/)
            .map((block) => block.trim())
            .filter((block) => block !== '');

          return h(
            'div',
            { role: 'group', 'aria-label': BTW_LABEL, 'aria-live': 'polite', style: commandCardStyle },
            h(
              'div',
              { style: folded ? commandHeaderFoldedStyle : commandHeaderStyle },
              h(
                'span',
                { style: commandQuestionStyle },
                h('span', { style: commandQuestionLabelStyle }, BTW_LABEL),
                ' ',
                question
              ),
              h(
                'button',
                { type: 'button', style: foldButtonStyle, 'aria-expanded': !folded, onClick: toggleFold },
                folded ? UNFOLD_LABEL : FOLD_LABEL
              )
            ),
            folded ? null : h(
              'div',
              { style: { ...commandAnswerStyle, ...(error ? commandAnswerErrorStyle : null) } },
              blocks.map((block, index) => commandParagraph(block, 'p-' + index))
            )
          );
        }

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'btw',
          order: 5,
        }, BtwDockEntry));

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'btw',
          order: 1100,
        }, BtwDialogHost));

        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: PACKAGE_NAME,
        }, BtwSettings));

        ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
          name: 'conversation.chat.commandview',
          key: 'btw',
        }, BtwCommandCard));
      },
    };
  },
});
