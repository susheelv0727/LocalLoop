import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, mutate } from './db.js';
import { synchronize } from './sync.js';
import { authClient } from './auth.js';
import './style.css';

async function api(action, options = {}) {
  const response = await fetch(`/api/social?action=${action}${options.query || ''}`, {
    method: options.method || 'GET',
    credentials: 'same-origin',
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: 'no-store',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function AuthScreen() {
  const [mode, setMode] = useState('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const result = mode === 'signup'
        ? await authClient.signUp.email({ name: name.trim(), email: email.trim(), password })
        : await authClient.signIn.email({ email: email.trim(), password });
      if (result.error) throw new Error(result.error.message);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <main className="auth-shell"><section className="auth-card">
    <div className="brand"><span className="logo">↻</span> LocalLoop</div>
    <p className="tag">Your people, your conversations, even when signal drops.</p>
    <div className="auth-tabs"><button className={mode === 'signup' ? 'selected' : 'quiet'} onClick={() => setMode('signup')}>Create account</button><button className={mode === 'signin' ? 'selected' : 'quiet'} onClick={() => setMode('signin')}>Sign in</button></div>
    <form className="stack" onSubmit={submit}>
      {mode === 'signup' && <label>Name<input required maxLength={80} value={name} onChange={e => setName(e.target.value)} autoComplete="name" /></label>}
      <label>Email<input required type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" /></label>
      <label>Password<input required type="password" minLength={8} value={password} onChange={e => setPassword(e.target.value)} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button disabled={busy}>{busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Sign in'}</button>
    </form>
  </section></main>;
}

function ProfileSetup({ user, done }) {
  const [username, setUsername] = useState(user.name.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) || 'member');
  const [bio, setBio] = useState('');
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault(); setError('');
    try { const result = await api('profile', { method: 'POST', body: { username, bio } }); done(result.profile); }
    catch (err) { setError(err.message); }
  }
  return <main className="auth-shell"><section className="auth-card"><h1>Set up your profile</h1><p className="tag">Choose a handle so people can find you.</p>
    <form className="stack" onSubmit={submit}><label>Handle<input required minLength={3} maxLength={24} pattern="[a-zA-Z0-9_]+" value={username} onChange={e => setUsername(e.target.value)} /></label><label>Bio <small>Optional · up to 160 characters</small><textarea maxLength={160} value={bio} onChange={e => setBio(e.target.value)} /></label>{error && <p role="alert" className="error">{error}</p>}<button>Save profile</button></form>
  </section></main>;
}

function App() {
  const { data: session, isPending } = authClient.useSession();
  const user = session?.user;
  const [profile, setProfile] = useState(null);
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState(null);
  const [status, setStatus] = useState('Starting…');
  const [offline, setOffline] = useState(false);
  const [connected, setConnected] = useState(navigator.onLine);
  const [error, setError] = useState('');
  const [view, setView] = useState('feed');
  const [feedIds, setFeedIds] = useState([]);
  const [search, setSearch] = useState('');
  const [people, setPeople] = useState([]);
  const [chats, setChats] = useState([]);
  const [activeChat, setActiveChat] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messageBody, setMessageBody] = useState('');
  const [commentsFor, setCommentsFor] = useState(null);
  const [comments, setComments] = useState([]);
  const [commentBody, setCommentBody] = useState('');
  const paused = useRef(false);
  const posts = useLiveQuery(() => db.posts.orderBy('createdAt').reverse().toArray(), [], []);
  const pending = useLiveQuery(() => db.outbox.where('actor').equals(user?.id || '__signed_out__').count(), [user?.id], 0);
  const rejected = useLiveQuery(async () => (await db.meta.get('rejections'))?.value || [], [], []);

  async function syncNow() {
    if (!user || !connected || offline) return;
    await synchronize(setStatus, user.id, () => paused.current || !navigator.onLine);
    const cached = await db.meta.get(`feed:${user.id}`);
    setFeedIds(cached?.value || []);
  }

  useEffect(() => {
    if (!user) { setProfile(null); return; }
    let active = true;
    db.meta.get(`profile:${user.id}`).then(cached => {
      if (active && cached?.value) setProfile(cached.value);
    });
    api('profile').then(result => {
      if (!active) return;
      if (result.profile) {
        setProfile(result.profile);
        db.meta.put({ key: `profile:${user.id}`, value: result.profile });
      }
    }).catch(err => setError(err.message));
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    db.meta.get(`feed:${user.id}`).then(cached => setFeedIds(cached?.value || []));
  }, [user?.id]);

  useEffect(() => {
    const online = () => { setConnected(true); syncNow(); };
    const off = () => { setConnected(false); setStatus('Offline — changes saved on this device'); };
    window.addEventListener('online', online); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', online); window.removeEventListener('offline', off); };
  }, [user?.id, connected, offline]);

  useEffect(() => {
    if (!user || !profile) return;
    syncNow();
    const timer = setInterval(syncNow, 5000);
    return () => clearInterval(timer);
  }, [user?.id, profile?.username, connected, offline]);

  useEffect(() => {
    if (view !== 'discover' || search.trim().length < 2) { setPeople([]); return; }
    let active = true;
    const timer = setTimeout(() => api('people', { query: `&q=${encodeURIComponent(search.trim())}` }).then(r => active && setPeople(r.people)).catch(err => setError(err.message)), 250);
    return () => { active = false; clearTimeout(timer); };
  }, [search, view]);

  async function loadChats() { try { const result = await api('chats'); setChats(result.chats); } catch (err) { setError(err.message); } }
  useEffect(() => { if (user && profile && view === 'messages') loadChats(); }, [user?.id, profile?.username, view]);
  useEffect(() => {
    if (!activeChat) return;
    let active = true;
    const load = () => api('messages', { query: `&conversationId=${encodeURIComponent(activeChat.conversation_id || activeChat.id)}` }).then(r => active && setMessages(r.messages)).catch(err => active && setError(err.message));
    load(); const timer = setInterval(load, 2500);
    return () => { active = false; clearInterval(timer); };
  }, [activeChat?.conversation_id, activeChat?.id]);

  const visiblePosts = useMemo(() => posts.filter(p => feedIds.includes(p.id) || (p.author === user?.id && p.pending)), [posts, feedIds, user?.id]);

  if (isPending) return <main className="auth-shell"><p>Loading LocalLoop…</p></main>;
  if (!user) return <AuthScreen />;
  if (!profile) return <ProfileSetup user={user} done={value => {
    setProfile(value);
    db.meta.put({ key: `profile:${user.id}`, value });
  }} />;

  async function action(type, id, fields = {}) {
    try { setError(''); await mutate(type, id, fields, user.id); if (connected && !offline) syncNow(); return true; }
    catch (err) { setError(err.message); return false; }
  }
  async function submitPost(event) {
    event.preventDefault();
    if (await action(editing ? 'edit' : 'create', editing || crypto.randomUUID(), { body })) { setBody(''); setEditing(null); }
  }
  async function startChat(person) {
    try { const result = await api('chats', { method: 'POST', body: { userId: person.id } }); await loadChats(); setActiveChat({ conversation_id: result.conversationId, user_id: person.id, name: person.name, username: person.username }); setView('messages'); }
    catch (err) { setError(err.message); }
  }
  async function sendMessage(event) {
    event.preventDefault(); if (!messageBody.trim() || !activeChat) return;
    const text = messageBody; setMessageBody('');
    try { await api('messages', { method: 'POST', body: { conversationId: activeChat.conversation_id || activeChat.id, body: text } }); const r = await api('messages', { query: `&conversationId=${encodeURIComponent(activeChat.conversation_id || activeChat.id)}` }); setMessages(r.messages); await loadChats(); }
    catch (err) { setMessageBody(text); setError(err.message); }
  }
  async function showComments(post) {
    setCommentsFor(commentsFor === post.id ? null : post.id);
    try { const result = await api('comments', { query: `&postId=${encodeURIComponent(post.id)}` }); setComments(result.comments); }
    catch (err) { setError(err.message); }
  }
  async function addComment(event) {
    event.preventDefault(); if (!commentsFor || !commentBody.trim()) return;
    try { await api('comments', { method: 'POST', body: { postId: commentsFor, body: commentBody } }); setCommentBody(''); const result = await api('comments', { query: `&postId=${encodeURIComponent(commentsFor)}` }); setComments(result.comments); }
    catch (err) { setError(err.message); }
  }
  async function follow(person) {
    try { await api('follow', { method: person.following ? 'DELETE' : 'POST', body: { userId: person.id } }); setPeople(people.map(p => p.id === person.id ? { ...p, following: !p.following } : p)); await syncNow(); }
    catch (err) { setError(err.message); }
  }
  function toggleOffline() { paused.current = !paused.current; setOffline(paused.current); if (!paused.current) syncNow(); }

  return <div className="social-layout">
    <aside className="social-sidebar"><div className="brand"><span className="logo">↻</span> LocalLoop</div><p className="tag">Social, even without signal.</p>
      <nav className="social-nav"><button className={view === 'feed' ? 'nav-active' : ''} onClick={() => setView('feed')}>⌂ &nbsp; Home feed</button><button className={view === 'discover' ? 'nav-active' : ''} onClick={() => setView('discover')}>◎ &nbsp; Discover people</button><button className={view === 'messages' ? 'nav-active' : ''} onClick={() => { setView('messages'); setActiveChat(null); }}>✉ &nbsp; Messages</button></nav>
      <div className="profile"><span className="avatar">{profile.username[0].toUpperCase()}</span><div><b>{user.name}</b><small>@{profile.username}</small></div></div><button className="quiet signout" onClick={() => authClient.signOut()}>Sign out</button>
    </aside>
    <main className="social-main">
      <header><div><small>YOUR TIMELINE</small><h1>{view === 'feed' ? 'Home' : view === 'discover' ? 'Discover' : 'Messages'}</h1></div><span className={'pill ' + (offline || !connected ? 'warn' : '')}>{offline || !connected ? '● Offline' : '● Online'}</span></header>
      {error && <p role="alert" className="error">{error}</p>}
      {view === 'feed' && <>
        <section className="composer"><form onSubmit={submitPost}><label htmlFor="post">{editing ? 'Edit your post' : 'What’s happening?'}</label><textarea id="post" value={body} onChange={e => setBody(e.target.value)} maxLength={280} placeholder="Share something with your people…"/><div className="composefoot"><small>{body.length}/280</small><button disabled={!body.trim()}>{editing ? 'Save changes' : 'Post'}</button></div></form></section>
        <div className="feedhead"><b>Following feed</b><small>{visiblePosts.length} cached posts</small></div>
        {visiblePosts.length === 0 && <section className="empty"><h2>Your feed starts here</h2><p>Follow people in Discover. Posts you have loaded stay available offline.</p><button onClick={() => setView('discover')}>Find people</button></section>}
        {visiblePosts.map(post => <article key={post.id}><div className="posttop"><span className="avatar">{(post.authorName || (post.author === user.id ? user.name : 'L'))[0].toUpperCase()}</span><div><b>{post.authorName || (post.author === user.id ? user.name : 'LocalLoop member')}</b><small>@{post.authorUsername || profile.username} · {new Date(post.createdAt).toLocaleString()}</small></div></div><p className="postbody">{post.body}</p><div className="actions"><button className={'quiet ' + (post.likedBy?.includes(user.id) ? 'liked' : '')} onClick={() => action('like', post.id)}>{post.likedBy?.includes(user.id) ? '♥' : '♡'} {post.likedBy?.length || 0}</button><button className="quiet" onClick={() => showComments(post)}>Comments</button>{post.author === user.id && <><button className="quiet" onClick={() => { setEditing(post.id); setBody(post.body); document.getElementById('post')?.focus(); }}>Edit</button><button className="quiet danger" onClick={() => confirm('Delete this post?') && action('delete', post.id)}>Delete</button></>}</div>
          {commentsFor === post.id && <div className="comments"><form onSubmit={addComment}><input value={commentBody} onChange={e => setCommentBody(e.target.value)} maxLength={500} placeholder="Write a comment…"/><button disabled={!commentBody.trim()}>Reply</button></form>{comments.map(c => <p key={c.id}><b>{c.author_name}</b> {c.body}</p>)}</div>}
        </article>)}
      </>}
      {view === 'discover' && <section className="panel"><h2>Find people</h2><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search names or handles…"/><div className="people-list">{people.map(person => <div className="person-row" key={person.id}><span className="avatar">{person.name?.[0]?.toUpperCase() || '?'}</span><div className="person-info"><b>{person.name}</b><small>@{person.username}</small><small>{person.bio}</small></div><button className="secondary" onClick={() => follow(person)}>{person.following ? 'Following' : 'Follow'}</button><button className="quiet" onClick={() => startChat(person)}>Message</button></div>)}</div></section>}
      {view === 'messages' && <section className="messenger"><div className="chat-list"><h2>Chats</h2>{chats.map(chat => <button key={chat.conversation_id} className={'chat-row ' + (activeChat?.conversation_id === chat.conversation_id ? 'selected' : '')} onClick={() => setActiveChat(chat)}><b>{chat.name}</b><small>@{chat.username}</small><small>{chat.last_message || 'Start a conversation'}</small></button>)}{!chats.length && <p className="tag">Find someone in Discover and tap Message.</p>}</div><div className="chat-window">{activeChat ? <><header className="chat-header"><b>{activeChat.name}</b><small>@{activeChat.username}</small></header><div className="message-list">{messages.map(message => <div key={message.id} className={'bubble ' + (message.sender_id === user.id ? 'mine' : '')}><p>{message.body}</p><small>{new Date(message.created_at).toLocaleTimeString([], {hour:'numeric', minute:'2-digit'})}</small></div>)}</div><form className="send-message" onSubmit={sendMessage}><input value={messageBody} onChange={e => setMessageBody(e.target.value)} maxLength={4000} placeholder="Message…"/><button disabled={!messageBody.trim() || !connected}>Send</button></form></> : <div className="empty"><h2>Your messages</h2><p>Choose a conversation or find someone to message.</p></div>}</div></section>}
    </main>
    <aside className="social-inspector"><h2>Offline & sync</h2><div className="metric"><small>YOUR PENDING POSTS</small><strong className={pending ? 'amber' : ''}>{pending}</strong></div><p role="status" className="status">{offline || !connected ? 'Offline — posts are saved on this device.' : status}</p><button className="wide secondary" onClick={toggleOffline}>{offline ? 'Resume sync' : 'Simulate offline'}</button><button className="wide quiet" disabled={offline || !connected} onClick={syncNow}>Sync now</button><div className="explain"><b>Local first</b><p>Posts queue in IndexedDB offline. Messages need a connection and refresh every few seconds.</p></div>{rejected.length > 0 && <div className="error">{rejected.slice(-3).map(x => <p key={x.opId}>{x.reason}</p>)}</div>}</aside>
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(console.error);
