import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../app/providers.jsx';
import { getUserFacingError } from '../../app/user-facing-error.js';
import { AuthorIdentity } from '../../components/AuthorIdentity.jsx';
import { ResourceErrorBanner, ResourceState } from '../../components/ResourceState.jsx';
import { ReportResourceDialog } from '../../features/moderation/ReportResourceDialog.jsx';
import { ensureClientMessageId, listConversations, listMessages, sendMessage } from '../../services/community-service.js';
import { getCommunicationRuntime, SIGNAL_MESSAGES } from '../../services/communication-runtime.js';
import { Button, ChatComposer, ChatComposerInput, ChatSendButton, Icon, IconButton, useToast } from '../../ui/index.js';
import { conversationIdOf, conversationRecipientOf, formatMessageTime, reportableMessageId } from './message-utils.js';
import { prependMessagePage, reconcileLatestMessagePage } from './message-history.js';

export function conversationPeerOf(item, currentUserId) {
  if (!item) return null;
  const handle = item.peer_username || item.recipient_username || item.username || null;
  const uid = [item.peer_uid, item.recipient_uid, item.other_user_uid, item.participant_uid].find((value) => /^\d{12}$/.test(String(value || '')) && String(value) !== String(currentUserId)) || null;
  const title = handle || item.peer_name || item.recipient_name || item.title || '私信对象';
  const status = item.online === true
    ? '在线'
    : item.mutual_following === true
      ? '互相关注'
      : typeof item.status === 'string' && item.status.trim()
        ? item.status.trim()
        : '私信会话';
  return {
    title,
    handle,
    uid,
    avatar: item.peer_avatar || item.recipient_avatar || item.avatar || '',
    recipientId: conversationRecipientOf(item, currentUserId),
    status,
  };
}

function ConversationStateBoundary({ children, standalone }) {
  if (!standalone) return children;
  return <section className="message-workspace-chat is-standalone" aria-label="私信会话">
    <header className="message-chat-header"><Link className="message-chat-back" to="/messages" aria-label="返回私信列表">←</Link><strong className="message-state-title">私信</strong></header>
    <div className="message-state-boundary">{children}</div>
  </section>;
}

export function ConversationThreadSkeleton({ standalone = false }) {
  return <section className={`message-workspace-chat message-thread-skeleton-shell${standalone ? ' is-standalone' : ''}`} role="status" aria-label="会话加载中">
    <header className="message-chat-header">{standalone && <Link className="message-chat-back" to="/messages" aria-label="返回私信列表">←</Link>}<i className="message-skeleton-avatar" aria-hidden="true" /><span className="message-skeleton-peer" aria-hidden="true"><i /><i /></span></header>
    <div className="message-thread message-thread-skeleton" aria-hidden="true"><i className="message-skeleton-bubble is-incoming" /><i className="message-skeleton-bubble is-outgoing" /><i className="message-skeleton-bubble is-incoming short" /><i className="message-skeleton-bubble is-outgoing short" /></div>
    <div className="message-composer message-composer-skeleton" aria-hidden="true"><i /><i /></div>
  </section>;
}

function conversationAccessLost(error) {
  return [401, 403, 404].includes(Number(error?.status));
}

function captureMessageViewport(node) {
  if (!node) return null;
  const top = node.getBoundingClientRect().top;
  const anchor = [...node.querySelectorAll('[data-message-key]')].find((row) => row.getBoundingClientRect().bottom > top);
  return {
    atBottom: node.scrollHeight - node.scrollTop - node.clientHeight < 32,
    key: anchor?.dataset.messageKey,
    offset: anchor ? anchor.getBoundingClientRect().top - top : 0,
    scrollTop: node.scrollTop,
  };
}

export function ConversationPanel(props) {
  const auth = useAuth();
  // 会话或登录用户变化后不复用已加载的私信历史。
  return <ConversationPanelContent key={JSON.stringify([props.conversationId, auth.session?.uid])} {...props} auth={auth} />;
}

function ConversationPanelContent({ conversationId, initialRecipientId = null, standalone = false, auth }) {
  const toast = useToast();
  const currentUserId = auth.session?.uid;
  const numericId = Number(conversationId);
  const validId = Number.isInteger(numericId) && numericId > 0;
  const [state, setState] = useState({ status: 'loading', items: [], error: null, nextCursor: null, hasMore: false, loadedOlder: false });
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyFailure, setHistoryFailure] = useState(null);
  const [peer, setPeer] = useState(null);
  const [recipientId, setRecipientId] = useState(() => /^\d{12}$/.test(String(initialRecipientId || '')) ? String(initialRecipientId) : null);
  const [body, setBody] = useState('');
  const [pending, setPending] = useState([]);
  const [busy, setBusy] = useState(false);
  const [reportTargetId, setReportTargetId] = useState(null);
  const threadRef = useRef(null);
  const loadRequestRef = useRef(0);
  const historyRequestRef = useRef(null);
  const viewportRef = useRef(null);
  const sendingRef = useRef(false);

  const load = useCallback(async ({ background = false } = {}) => {
    if (!auth.isAuthenticated || !validId) return;
    const requestId = ++loadRequestRef.current;
    setState((current) => ({ ...current, status: background && current.status === 'success' ? 'success' : 'loading', error: null }));
    try {
      const [messages, conversations] = await Promise.all([listMessages(numericId), listConversations()]);
      if (requestId !== loadRequestRef.current) return;
      const currentUserId = String(auth.session?.uid || '');
      const conversation = conversations.items.find((item) => conversationIdOf(item) === numericId);
      const nextPeer = conversationPeerOf(conversation, currentUserId);
      const fromMessages = messages.items.map((item) => item.sender_uid).find((uid) => /^\d{12}$/.test(String(uid || '')) && String(uid) !== currentUserId);
      setPeer(nextPeer);
      setRecipientId((current) => current || nextPeer?.recipientId || fromMessages || null);
      setState((current) => ({ ...reconcileLatestMessagePage(background ? current : null, messages), status: 'success', error: null }));
      setPending((current) => current.filter((item) => !messages.items.some((row) => row.client_message_id === item.client_message_id)));
    } catch (error) {
      if (requestId !== loadRequestRef.current) return;
      if (conversationAccessLost(error)) {
        viewportRef.current = null;
        historyRequestRef.current = null;
        setHistoryLoading(false);
        setPending([]);
        setState({ status: 'error', items: [], error, nextCursor: null, hasMore: false, loadedOlder: false });
      } else {
        setState((current) => ({ ...current, status: current.status === 'success' ? 'success' : 'error', error }));
      }
    }
  }, [auth.isAuthenticated, auth.session?.uid, numericId, validId]);
  useEffect(() => {
    if (auth.status === 'ready' && auth.isAuthenticated && validId) void load();
  }, [auth.isAuthenticated, auth.status, load, validId]);
  useEffect(() => () => { loadRequestRef.current += 1; historyRequestRef.current = null; }, []);
  useEffect(() => {
    if (!auth.isAuthenticated || !validId) return undefined;
    const runtime = getCommunicationRuntime();
    const unsubscribe = runtime.subscribe((topic) => { if (topic === SIGNAL_MESSAGES) void load({ background: true }); });
    void runtime.start();
    return () => unsubscribe();
  }, [auth.isAuthenticated, load, validId]);

  const loadOlder = async () => {
    const cursor = state.nextCursor;
    if (!auth.isAuthenticated || !validId || !state.hasMore || !cursor || historyRequestRef.current) return;
    const request = { cursor };
    historyRequestRef.current = request;
    setHistoryLoading(true);
    setHistoryFailure(null);
    try {
      const page = await listMessages(numericId, { cursor });
      if (historyRequestRef.current !== request) return;
      if (page.hasMore && (!page.nextCursor || page.nextCursor === cursor)) throw new Error('SDK 契约错误：私信历史游标未推进。');
      setState((current) => prependMessagePage(current, page, cursor));
    } catch (error) {
      if (historyRequestRef.current === request) {
        if (conversationAccessLost(error)) {
          viewportRef.current = null;
          loadRequestRef.current += 1;
          setPending([]);
          setState({ status: 'error', items: [], error, nextCursor: null, hasMore: false, loadedOlder: false });
        } else {
          setHistoryFailure({ cursor, error });
        }
      }
    } finally {
      if (historyRequestRef.current === request) {
        historyRequestRef.current = null;
        setHistoryLoading(false);
      }
    }
  };

  const transmit = async (message) => {
    if (!recipientId || sendingRef.current) return;
    sendingRef.current = true;
    setBusy(true);
    setPending((current) => current.map((item) => item.client_message_id === message.client_message_id ? { ...item, status: 'sending', error: '' } : item));
    try {
      const result = await sendMessage({ recipientUid: recipientId, body: message.body, clientMessageId: message.client_message_id });
      setPending((current) => current.map((item) => item.client_message_id === message.client_message_id ? { ...item, id: result?.id, status: 'sent' } : item));
      void load({ background: true });
    } catch (error) {
      setPending((current) => current.map((item) => item.client_message_id === message.client_message_id ? { ...item, status: 'failed', error: getUserFacingError(error, { fallback: '私信没有发送，点击重试。', validationFallback: '私信内容不符合要求，请修改后重试。' }) } : item));
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  };

  const send = async () => {
    const value = body.trim();
    if (!value || !recipientId || sendingRef.current) return;
    const message = { client_message_id: ensureClientMessageId(''), body: value, sender_uid: auth.session?.uid, status: 'sending', created_at: new Date().toISOString() };
    viewportRef.current = null;
    setPending((current) => [...current, message]);
    setBody('');
    await transmit(message);
  };
  const rows = useMemo(() => [
    ...state.items.map((item) => ({ item, reportId: reportableMessageId(item, currentUserId) })),
    ...pending.filter((item) => !state.items.some((row) => row.client_message_id === item.client_message_id))
      .map((item) => ({ item, reportId: null })),
  ], [currentUserId, pending, state.items]);

  useLayoutEffect(() => {
    const node = threadRef.current;
    if (!node || state.status !== 'success') return;
    const previous = viewportRef.current;
    if (!previous || previous.atBottom) {
      node.scrollTop = node.scrollHeight;
    } else {
      const anchor = [...node.querySelectorAll('[data-message-key]')].find((row) => row.dataset.messageKey === previous.key);
      node.scrollTop = anchor
        ? node.scrollTop + anchor.getBoundingClientRect().top - node.getBoundingClientRect().top - previous.offset
        : previous.scrollTop;
    }
    viewportRef.current = captureMessageViewport(node);
  }, [rows, state.status, historyLoading, state.hasMore]);

  if (!validId) return <ConversationStateBoundary standalone={standalone}><ResourceState status="error" title="会话地址无效" description="请返回私信列表后重新选择会话。" actionLabel="返回私信" onRetry={() => { window.location.href = '/messages'; }} /></ConversationStateBoundary>;
  if (auth.status === 'checking') return <ConversationThreadSkeleton standalone={standalone} />;
  if (auth.status === 'error') return <ConversationStateBoundary standalone={standalone}><ResourceState status="error" error={auth.error} onRetry={auth.refresh} /></ConversationStateBoundary>;
  if (!auth.isAuthenticated) return <ConversationStateBoundary standalone={standalone}><ResourceState status="empty" emptyTitle="登录后查看会话" emptyDescription="游客会话不能读取私人对话。" emptyAction={<Link className="action-link action-link-primary" to="/auth/login">去登录</Link>} /></ConversationStateBoundary>;

  if (state.status === 'loading') return <ConversationThreadSkeleton standalone={standalone} />;
  if (state.status === 'error') return <ConversationStateBoundary standalone={standalone}><ResourceState status="error" error={state.error} onRetry={load} /></ConversationStateBoundary>;

  return <section className={`message-workspace-chat${standalone ? ' is-standalone' : ''}`} aria-label={`${peer?.title || `会话 ${numericId}`}的聊天内容`}>
      <header className="message-chat-header">
        {standalone && <Link className="message-chat-back" to="/messages" aria-label="返回私信列表">←</Link>}
        <AuthorIdentity author={peer?.title || `会话 ${numericId}`} uid={peer?.uid} handle={peer?.handle} avatarUrl={peer?.avatar} meta={peer?.status} size="md" variant="list" className="message-chat-identity" />
      </header>
      {state.error && <ResourceErrorBanner error={state.error} onRetry={() => void load({ background: true })} />}
      {(state.hasMore || state.loadedOlder) && <div className="message-history-controls">
        {historyFailure?.cursor === state.nextCursor
          ? <ResourceErrorBanner error={historyFailure.error} onRetry={() => void loadOlder()} />
          : state.hasMore
            ? <Button className="message-history-button" type="button" label="加载更早消息" variant="ghost" size="lg" isDisabled={historyLoading || !state.nextCursor} isLoading={historyLoading} onClick={() => void loadOlder()} />
            : <span className="message-history-end" role="status">已加载全部消息</span>}
      </div>}
      <section className="message-thread" ref={threadRef} tabIndex={0} aria-label="消息记录" aria-live="polite" onScroll={() => { viewportRef.current = captureMessageViewport(threadRef.current); }}>
        {rows.length ? rows.map(({ item, reportId }, index) => {
          const own = String(item.sender_uid || '') === String(currentUserId || '');
          const failed = item.status === 'failed';
          return <article className={`message-bubble${own ? ' is-own' : ''}${failed ? ' is-failed' : ''}`} key={item.id || item.client_message_id || index} data-message-key={String(item.id || item.client_message_id || index)}>
            <p>{item.body || item.content}</p>
            <footer>
              <span>{item.status === 'sending' ? '发送中…' : failed ? item.error : formatMessageTime(item.created_at)}</span>
              {failed && <Button type="button" label="重试" variant="ghost" size="sm" isDisabled={busy} onClick={() => void transmit(item)} />}
              {reportId && <IconButton className="message-report-button" type="button" label="举报这条私信" tooltip="举报这条私信" variant="ghost" size="lg" icon={<Icon name="flag" size={17} />} onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true });
                setReportTargetId(reportId);
              }} />}
            </footer>
          </article>;
        }) : <div className="message-empty"><strong>还没有消息</strong><span>{recipientId ? '发送第一条消息开始对话。' : '服务端尚未提供该会话的对方用户标识，因此暂时不能发送。'}</span></div>}
      </section>
      <ChatComposer className="message-composer" value={body} onChange={setBody} onSubmit={send} placeholder="写一条私信" isDisabled={busy || !recipientId} density="comfortable" elevation="none" status={!recipientId ? { type: 'warning', message: '收件人标识不可用，发送功能已禁用。' } : undefined} footerActions={<span className="message-composer-hint">Enter 发送 · Shift+Enter 换行</span>} sendButton={<ChatSendButton isDisabled={busy || !recipientId || !body.trim()} />} input={<ChatComposerInput label="写一条私信" value={body} onChange={setBody} maxLength={2000} maxRows={6} />} />
      <ReportResourceDialog
        isOpen={Boolean(reportTargetId)}
        onOpenChange={(open) => { if (!open) setReportTargetId(null); }}
        resourceType="message"
        resourceId={reportTargetId}
        title="举报这条私信"
        onFeedback={(body) => toast({ body, uniqueID: 'message-report', collisionBehavior: 'overwrite' })}
      />
    </section>;
}
