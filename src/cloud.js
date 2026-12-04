/* =====================================================================
   v2.3 Cloud saves (sign in with Google).
   The game keeps saving on this device as always. Signed in, every saved player is also kept on the
   player's Google account (Supabase table ft_saves in the game's own project;
   see server/ft_cloud_saves.sql), so the same players show up on any phone or computer.
   Devices merge player by player: the most recently played copy of each player wins, and a player
   removed on one device (a "gone" mark) is removed everywhere.
   ===================================================================== */
const FC={url:'https://ecvvfaxbsgrcybogtcyr.supabase.co',key:'sb_publishable_Rv-1hy2mJ5fTpRx0PQHsKA_liv1J9mP',
 lib:'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js',
 sb:null,user:null,busy:false,timer:0,err:null,last:0,ready:false};
const FC_META='friendsTrivia_cloud',FC_AUTH='ft-auth';
function fcMeta(){try{return JSON.parse(localStorage.getItem(FC_META))||{}}catch(e){return{}}}
function fcSetMeta(m){try{localStorage.setItem(FC_META,JSON.stringify(m))}catch(e){}}
function fcWho(){const u=FC.user;if(!u)return'';const m=u.user_metadata||{};return m.full_name||m.name||u.email||'your account'}
function fcAgo(t){if(!t)return'not yet';const s=Math.max(0,(Date.now()-t)/1000);if(s<60)return'just now';if(s<3600)return Math.round(s/60)+' min ago';if(s<86400)return Math.round(s/3600)+' hr ago';return new Date(t).toLocaleDateString()}
function fcLib(){if(window.supabase&&window.supabase.createClient)return Promise.resolve();
 return new Promise((ok,bad)=>{const s=document.createElement('script');s.src=FC.lib;s.async=true;s.onload=()=>ok();s.onerror=()=>bad(new Error('lib'));document.head.appendChild(s)})}
async function fcSb(){await fcLib();if(!FC.sb)FC.sb=window.supabase.createClient(FC.url,FC.key,{auth:{storageKey:FC_AUTH,persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,flowType:'pkce'}});return FC.sb}

// ---- merging this device's players with the account's ----
function fcMerge(a,b){const out={saves:{},gone:Object.assign({},a.gone||{})};
 for(const[k,t]of Object.entries(b.gone||{}))out.gone[k]=Math.max(out.gone[k]||0,t||0);
 const names=new Set([...Object.keys(a.saves||{}),...Object.keys(b.saves||{})]);
 for(const n of names){const x=(a.saves||{})[n],y=(b.saves||{})[n];const pick=!x?y:!y?x:((y.updated||0)>(x.updated||0)?y:x);
  if(pick&&!((out.gone[n]||0)>(pick.updated||0)))out.saves[n]=pick}
 return out}
function fcLocal(){const st=loadStore();return{saves:st.saves||{},gone:st.gone||{}}}
function fcSame(a,b){return JSON.stringify(a)===JSON.stringify(b)}
function fcApply(m){const st=loadStore();
 // the player being played right now is never replaced mid-game by an older copy
 if(S&&state!=='title'&&m.saves[S.name]&&(m.saves[S.name].updated||0)<(S.updated||0))m.saves[S.name]=S;
 st.saves=m.saves;st.gone=m.gone;if(st.cur&&!st.saves[st.cur])st.cur=Object.keys(st.saves)[0]||null;writeStore(st);
 if(state==='title')setupTitle()}

// ---- start-up: finish a Google sign-in that just came back, or pick up an existing one ----
async function fcInit(){
 const q=new URLSearchParams(location.search),h=new URLSearchParams(location.hash.slice(1));
 const back=q.has('code')||q.has('error')||h.has('access_token')||h.has('error');
 let has=false;try{has=!!localStorage.getItem(FC_AUTH)}catch(e){}
 if(!back&&!has){FC.ready=true;fcUI();setTimeout(fcNewsWhenReady,800);return}
 try{const sb=await fcSb();sb.auth.onAuthStateChange((ev,sess)=>{const u=sess&&sess.user;FC.user=u&&!u.is_anonymous?u:null;fcUI()});
  const{data}=await sb.auth.getSession();const u=data&&data.session&&data.session.user;FC.user=u&&!u.is_anonymous?u:null}
 catch(e){FC.err=String(e&&e.message||e)}
 const bad=q.get('error_description')||h.get('error_description');
 if(back){try{history.replaceState(null,'',location.pathname)}catch(e){}}
 FC.ready=true;fcUI();
 if(bad){toast('☁️ Google sign-in didn\'t finish. Try again in a moment.');return}
 if(FC.user){if(back)toast('☁️ Signed in as '+fcWho());fcSync()}else setTimeout(fcNewsWhenReady,800)}
function fcNewsWhenReady(){if(typeof ART_LOAD!=='undefined'&&!ART_LOAD.done){setTimeout(fcNewsWhenReady,400);return}setTimeout(fcNews,900)}
async function fcSignIn(){if(S&&state!=='title')save();
 try{const sb=await fcSb();const r=await sb.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin+location.pathname}});if(r.error)throw r.error}
 catch(e){toast('☁️ Couldn\'t start Google sign-in. Try again in a moment.')}}
async function fcSignOut(){try{await fcUpload(true)}catch(e){}try{await FC.sb.auth.signOut({scope:'local'})}catch(e){}
 FC.user=null;fcSetMeta({});fcUI();toast('☁️ Signed out. Your players are still saved on this device.')}

// ---- keeping this device and the account in step ----
async function fcSync(tries=3){const u=FC.user;if(!u||FC.busy)return;FC.busy=true;FC.err=null;fcUI();
 try{for(let i=0;i<tries;i++){
   const r=await FC.sb.rpc('ft_save_get');if(r.error)throw r.error;const cloud=r.data,cv=cloud&&cloud.save||{saves:{},gone:{}};
   const merged=fcMerge(fcLocal(),cv);fcApply(merged);
   if(cloud&&fcSame(merged,{saves:cv.saves||{},gone:cv.gone||{}})){fcSetMeta({uid:u.id,dirty:false});FC.last=Date.now();return}
   const p=await FC.sb.rpc('ft_save_put',{p_save:merged,p_base:cloud?cloud.at:null});if(p.error)throw p.error;
   if(p.data&&p.data.conflict)continue;   // another device saved in between: merge again
   fcSetMeta({uid:u.id,dirty:false});FC.last=Date.now();return}}
 catch(e){FC.err=String(e&&e.message||e)}
 finally{FC.busy=false;fcUI()}}
function fcUpload(now){clearTimeout(FC.timer);FC.timer=0;if(!FC.user)return Promise.resolve();
 if(FC.busy){if(!now)FC.timer=setTimeout(fcUpload,5000);return Promise.resolve()}return fcSync()}
// every save marks the cloud out of date; it catches up a few seconds later, and when the app is put away
function fcDirty(){const m=fcMeta();if(!m.dirty){m.dirty=true;fcSetMeta(m)}if(FC.user&&!FC.timer)FC.timer=setTimeout(fcUpload,8000)}
document.addEventListener('visibilitychange',()=>{if(document.hidden&&FC.user&&fcMeta().dirty)fcUpload(true);else if(!document.hidden&&FC.user&&state==='title')fcSync()});

// ---- the cloud panel ----
function fcUI(){const b=$('#btnCloud');if(b)b.textContent=FC.user?'☁️ Cloud: on':'☁️ Cloud save';const s=$('#btnSetCloud');if(s)s.textContent=FC.user?'☁️ Cloud save: on':'☁️ Cloud save';
 const p=$('#cloudP');if(!p||p.classList.contains('hidden'))return;
 if(!FC.user){p.innerHTML=`<h3>☁️ Cloud save</h3><p>Sign in with Google to keep your players on your account. Then they'll be waiting on any phone, tablet or computer you play on.</p>
  <p class="sm">Your game keeps saving on this device either way. Only your players' progress is stored; nothing is posted or shared. <a href="privacy.html" target="_blank" rel="noopener">Privacy</a></p>
  <div class="row"><button id="fcIn" class="go">Sign in with Google</button><button id="fcX">Not now</button></div>`;
  $('#fcIn').onclick=fcSignIn}
 else{const n=Object.keys(loadStore().saves||{}).length;
  p.innerHTML=`<h3>☁️ Cloud save is on</h3><p>Signed in as <b>${esc(fcWho())}</b>.<br>${n} player${n===1?'':'s'} kept on your account · synced ${FC.busy?'now…':fcAgo(FC.last)}</p>
  ${FC.err?'<p class="sm err">Couldn\'t reach the cloud just now. It will try again on its own.</p>':''}
  <div class="row"><button id="fcSync" class="go">Sync now</button><button id="fcOut">Sign out</button><button id="fcX">Close</button></div>`;
  $('#fcSync').onclick=()=>fcSync();$('#fcOut').onclick=fcSignOut}
 $('#fcX').onclick=()=>p.classList.add('hidden')}
function openCloud(){const p=$('#cloudP');p.classList.remove('hidden');$('#setMenu').classList.add('hidden');fcUI();if(FC.user&&!FC.busy)fcSync()}

/* v2.3.1: a small one-time note on the title screen about cloud save, for anyone not signed in.
   Shown once per device, a moment after the title appears; it slides away on its own after 12 s. */
function fcNews(){let seen=false;try{seen=!!localStorage.getItem('friendsTrivia_newsCloud')}catch(e){}
 if(seen||FC.user||state!=='title')return;const el=$('#cloudNews');if(!el)return;
 try{localStorage.setItem('friendsTrivia_newsCloud','1')}catch(e){}
 const hide=()=>el.classList.remove('on');
 $('#cnGo').onclick=()=>{hide();openCloud()};$('#cnX').onclick=hide;
 setTimeout(()=>{if(state==='title')el.classList.add('on')},300);setTimeout(hide,12300)}
