/* JM Web · 隔离的设计原型，不请求 API，不读写账号或本地数据库。 */
'use strict';
(() => {
  const {books:seed,extended,initial,cover,comic,episode,uri}=JMArt;
  const params=new URLSearchParams(location.search);
  const longSample=params.has('long');
  document.documentElement.classList.toggle('roomy',params.has('roomy'));
  const books=longSample?seed.map(b=>({...b,title:extended[b.id]||b.title})):seed;
  const root = document.getElementById('demo');
  const sheet = document.getElementById('sheet');
  const notice = document.getElementById('notice');
  const $ = (sel,scope=document) => scope.querySelector(sel);
  const all = books.map(b=>b.id);
  const navItems = [['home','home','首页'],['category','grid','分类'],['week','calendar','每周'],['shelf','shelf','书架'],['me','me','我的']];
  const paths = {
    home:'M3 10L12 3l9 7v10q0 1-1 1h-5v-7H9v7H4q-1 0-1-1Z',
    grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    calendar:'M6 5h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V8q0-3 3-3ZM7 3v4m10-4v4M3 10h18M8 15l3 3 5-5',
    shelf:'M3 4h4v16H3zM10 4v16M13 5l4-1 4 15-4 1z',
    me:'M16.5 7a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM3 21q.5-7 9-7t9 7',
    search:'M18.5 10.5a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM16.4 16.4l5 5',
    recent:'M3 5v5h5M3.7 10a8.6 8.6 0 1 1 .5 6M12 7v5l3 2',
    sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
    moon:'M20.7 14a9 9 0 0 1-11-11A9.2 9.2 0 1 0 20.7 14Z',
    left:'M14.5 5l-7 7 7 7',right:'M9.5 5l7 7-7 7',down:'M5 9l7 7 7-7',back:'M20 12H4m7-7-7 7 7 7',
    close:'M6 6l12 12M6 18 18 6',add:'M12 4v16M4 12h16',check:'M4 12l5 5L20 6',
    more:'M4 12h.1m7.9 0h.1m7.9 0h.1',play:'M6 4l13 8-13 8Z',
    book:'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
    refresh:'M20 3v5h-5M4 21v-5h5M20 8A8 8 0 0 0 5 7m-1 9a8 8 0 0 0 15 1',
    star:'M12 2l3.1 6.3 7 1-5 4.9 1.2 7L12 18l-6.3 3.2 1.2-7-5-4.9 7-1Z',
    mark:'M5 5q0-2 2-2h10q2 0 2 2v16l-7-4.8L5 21Z',
    heart:'M12 21 3.8 13C-2 6 6 0 12 6.8 18 0 26 6 20.2 13Z',
    download:'M4 15v4q0 1.5 2 1.5h12q2 0 2-1.5v-4M12 3v12m-5-5 5 5 5-5',
    saved:'M4 15v4q0 1.5 2 1.5h12q2 0 2-1.5v-4M6 9l4 4 8-9',
    list:'M3 5h.5m4 0H21M3 12h.5m4 0H21M3 19h.5m4 0H21',sort:'M4 7l4-4 4 4M8 3v17m12-3-4 4-4-4m4 4V4',
    filters:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    folder:'M3 7q0-3 2-3h5l2 3h7q2 0 2 2v9q0 2-2 2H5q-2 0-2-2ZM3 10h18',
    prev:'M19 5 9 12l10 7ZM5 5v14',next:'M5 5l10 7-10 7ZM19 5v14',
    bars:'M4 20V10m8 10V4m8 16v-6',remove:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
    eye:'M2 12Q12-3 22 12Q12 27 2 12ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
    alert:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM12 6.8v6.3m0 3.7v.1',
  };
  function icon(id,size=21,solid=false) {
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg'), path=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('width',size);svg.setAttribute('height',size);svg.setAttribute('aria-hidden','true');
    path.setAttribute('d',paths[id]);path.setAttribute('stroke','currentColor');
    path.setAttribute('fill',solid?'currentColor':'none');
    path.setAttribute('stroke-width',id==='more'?3.7:1.85);
    path.setAttribute('stroke-linejoin','round');path.setAttribute('stroke-linecap','round');
    svg.append(path);return svg;
  }
  function h(type,attrs={},...children) {
    const el=document.createElement(type);
    if(typeof attrs==='string')el.className=attrs;
    else for(const [key,value] of Object.entries(attrs)) {
      if(value==null||value===false)continue;
      if(key.startsWith('on'))el.addEventListener(key.slice(2),value);
      else el.setAttribute(key,value===true?'':String(value));
    }
    el.append(...children.flat(Infinity).filter(c=>c!=null&&c!==false));return el;
  }
  const div=(cls,...kids)=>h('div',cls,...kids);
  const link=(dest,cls,...kids)=>h('a',{class:cls,href:'#'+dest},...kids);
  const button=(cls,title,click,...kids)=>h('button',{type:'button',class:cls,'aria-label':title,onclick:click},...kids);
  const ib=(name,title,fn)=>button('icon',title,fn,icon(name));
  const il=(key,title,dest)=>h('a',{class:'icon',href:'#'+dest,'aria-label':title},icon(key));
  const lineLink=(dest,name)=>link(dest,'muted label-link',name,icon('right',14));
  const section=(title,action)=>div('section-head',h('h2',{},title),action);
  const clamp=(i,n,min=0)=>Math.max(min,Math.min(n,Number(i)||0));
  const bookId=arg=>Number.isInteger(Number(arg))?clamp(arg,books.length-1):0;
  const artworks=new Map();
  function pic(id,cls='cover',scene=false) {
    const k=id+(scene?'scene':'');
    if(!artworks.has(k))artworks.set(k,uri(cover(id,scene)));
    return h('img',{class:cls,alt:'',src:artworks.get(k),decoding:'async',draggable:'false'});
  }
  const unit='话';
  const progress=new Map(initial.map(([id,ch,p])=>[id,{ch,p}]));
  const fav=new Set([0,1,2,3,4,5,6,7,8,9,10,11]);
  const saved=new Map([[0,new Set([90,91,92])],[3,new Set([22])]]);
  const likes=new Set();
  const folders=new Map([[1,'想看'],[3,'想看'],[4,'想看']]);
  const scheme=window.matchMedia('(prefers-color-scheme: dark)');
  const wide=window.matchMedia('(min-width:900px)');
  let theme=(params.has('preview')?'light':'auto'),showRecent=true,feed=0,selected=new Set(),listMode=longSample,resultsList=longSample,chapterList=false;
  let shelfFolder='全部',shelfSort='更新时间',shelfTerm='',recentScope='本机',weekPeriod='本期',weekType='新作';
  let searchHistory=[],filterOff=[],order='最新',categoryOrder='最新';
  let direction='向右翻页',brightness=100;
  let route='',arg='',serial=0,scrollTop=0,notifyTimer,dialogFocus,seq=0;
  const previous=new Map();
  const session=String(Date.now());
  let chapterBlock=0,descending=false,controls=false;
  const currentTheme=()=>theme==='auto'?(scheme.matches?'dark':'light'):theme;
  function paint(){document.documentElement.dataset.theme=currentTheme()}
  scheme.addEventListener('change',()=>{paint();if(route==='me')refresh()});
  function tip(msg){
    clearTimeout(notifyTimer);
    notice.textContent=msg;
    notifyTimer=setTimeout(()=>{notice.textContent=''},2400);
  }
  function dismiss(){
    if(!sheet.open)return;
    const target=dialogFocus;
    sheet.close();
    document.body.classList.remove('with-sheet');
    sheet.replaceChildren();
    if(target?.isConnected)target.focus({preventScroll:true});
  }
  const showSheet=(title,...children)=>{
    if(!sheet.open)dialogFocus=document.activeElement;
    sheet.replaceChildren(div('sheet-head',h('h2',{id:'sheet-title'},title),ib('close','关闭',dismiss)),div('sheet-body',...children));
    document.body.classList.add('with-sheet');
    if(!sheet.open)sheet.showModal();
    $('.sheet-body').scrollTop=0;
    $('button',sheet)?.focus({preventScroll:true});
  };
  function confirm(title,question,label,done,danger=false){
    showSheet(title,h('p','explain',question),div('buttons',button('sub',null,dismiss,'取消'),button(danger?'negative':'primary',null,()=>{dismiss();done()},label)));
  }
  function choose(title,options,chosen,select){
    showSheet(title,options.map(v=>button('line-option'+(v===chosen?' on':''),null,()=>{dismiss();select(v)},v,v===chosen&&icon('check',20))));
  }
  sheet.addEventListener('cancel',e=>{e.preventDefault();dismiss()});
  sheet.addEventListener('click',e=>{
    if(e.target!==sheet)return;
    const r=sheet.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismiss();
  });
  const path=()=>location.hash.slice(1)||'home';
  function go(dest,replace=false){
    dismiss();
    if(path()===dest&&!replace){window.scrollTo(0,0);return}
    previous.set(serial,{y:window.scrollY,rail:$('.resume-tray')?.scrollLeft||0,block:chapterBlock,desc:descending,
      query:route==='search'?{order,filterOff:[...filterOff],draft:$('.query input').value}:null,
      focus:[...root.querySelectorAll('a,button,input,select')].indexOf(document.activeElement)});
    const anchor=route==='shelf'&&dest==='manage'?window.scrollY:0;
    const next=replace?serial:++seq;
    const s={session,serial:next,depth:(history.state?.session===session?history.state.depth:0)+(replace?0:1)};
    history[replace?'replaceState':'pushState'](s,'','#'+dest);
    openPage(s);
    if(anchor)window.scrollTo(0,anchor);
  }
  function back(parent='home'){
    if(history.state?.session===session&&history.state?.depth)history.back();
    else go(parent,true);
  }
  function openPage(s,restore=false){
    dismiss();notice.textContent='';
    serial=s?.serial||0;
    const [r,...parts]=path().split('/');
    route=r;
    try{arg=decodeURIComponent(parts.join('/'))}catch{arg=''}
    if(route==='recent'&&arg==='local')recentScope='本机';
    const snapshot=restore&&previous.get(serial);
    if(route==='search'&&snapshot?.query)({order,filterOff}=snapshot.query);
    selected=route==='manage'&&arg==='example'?new Set([0]):new Set();
    controls=route==='tools'||route==='localtools';
    chapterBlock=snapshot?snapshot.block:Math.floor(((progress.get(bookId(arg))?.ch||1)-1)/24);
    descending=snapshot?snapshot.desc:false;
    render();
    window.scrollTo(0,snapshot?.y||0);
    if(snapshot?.query&&route==='search'){
      const field=$('.query input');
      field.value=snapshot.query.draft;
      $('.query .clear').hidden=!field.value;
    }
    if(snapshot?.rail&&$('.resume-tray'))$('.resume-tray').scrollLeft=snapshot.rail;
    const target=snapshot&&root.querySelectorAll('a,button,input,select')[snapshot.focus];
    if(target&&target.tagName!=='INPUT')target.focus({preventScroll:true});
    else $('#content')?.focus({preventScroll:true});
    if(route==='appearance'){
      const trigger=$('.preferences .line-option');
      trigger?.focus({preventScroll:true});trigger?.click();
    }
  }
  function refresh(reset=false){
    scrollTop=reset?0:window.scrollY;
    const focus=document.activeElement;
    const index=[...root.querySelectorAll('a,button,input,select')].indexOf(focus);
    const rail=$('.resume-tray')?.scrollLeft||0;
    render($('.query'));window.scrollTo(0,scrollTop);
    if(rail&&$('.resume-tray'))$('.resume-tray').scrollLeft=rail;
    const el=root.querySelectorAll('a,button,input,select')[index];
    if(el?.tagName==='BUTTON'&&focus?.tagName==='BUTTON')el.focus({preventScroll:true});
  }
  function primarySection(){
    if(['manage','recent','offline'].includes(route))return 'shelf';
    if(route==='appearance')return 'me';
    if(route==='list'||route==='rank')return 'category';
    return route;
  }
  function nav(cls){
    return h('nav',{class:cls,'aria-label':'主导航'},navItems.map(([key,ic,label])=>
      h('a',{href:'#'+key,'aria-current':primarySection()===key?'page':null},icon(ic,22),label)));
  }
  const brand=()=>h('a',{href:'#home','aria-label':'JM Web 首页',class:'wordmark'},h('span',{},'JM'),h('b',{},'Web'));
  const backButton=(parent)=>ib('back','返回上一页',()=>back(parent));
  const searchLink=()=>il('search','搜索漫画','search');
  function submitSearch(term){
    const value=String(term).trim();
    if(!value){go('search');return}
    searchHistory=[value,...searchHistory.filter(x=>x!==value)].slice(0,6);
    const dest='search/'+encodeURIComponent(value);
    if(path()===dest)refresh(true);
    else go(dest);
  }
  function searchForm(){
    const input=h('input',{type:'search',name:'query',value:route==='search'?arg:'','aria-label':'搜索漫画、作者或编号',placeholder:'搜索漫画、作者或编号',maxlength:60,autocomplete:'off',enterkeyhint:'search'});
    const clear=button('icon clear','清空搜索',()=>{input.value='';clear.hidden=true;input.focus()},icon('close',17));
    clear.hidden=!input.value;
    input.addEventListener('input',()=>{clear.hidden=!input.value});
    let composing=false;
    input.addEventListener('compositionstart',()=>{composing=true});
    input.addEventListener('compositionend',()=>{composing=false});
    input.addEventListener('keydown',e=>{
      if(e.isComposing||composing||e.keyCode===229)return;
      if(e.key==='Escape'){e.preventDefault();if(input.value)clear.click();else input.blur()}
    });
    return h('form',{class:'query',role:'search',onsubmit:e=>{e.preventDefault();if(!composing)submitSearch(input.value)}},
      div('field',h('button',{type:'submit',class:'magnify','aria-label':'提交关键词'},icon('search',18)),input,clear),
      h('button',{type:'submit',class:'submit'},'搜索'));
  }
  function header(){
    const historyLink=il('recent','阅读历史','recent');
    const top=div('mast-inner',brand(),nav('wide-nav'),div('query-slot'),historyLink,
      ib(currentTheme()==='dark'?'sun':'moon','切换明暗主题',()=>{theme=currentTheme()==='dark'?'light':'dark';paint();refresh()}));
    return h('header','mast',top);
  }
  const miniHeader=(name,...tools)=>div('page-title',h('h1',{},name),div('row',...tools));
  const tabs=(values,active,fn)=>div('tabs',values.map(v=>h('button',{type:'button','aria-pressed':String(v===active),onclick:()=>fn(v)},v)));
  const small=(text)=>h('span','meta',text);
  function meter(p){
    return h('span',{class:'meter','aria-hidden':'true'},h('i',{style:'width:'+Math.round(100*p/28)+'%'}));
  }
  const chapterText=ch=>'第 '+ch+' '+unit;
  const pageText=p=>p+' / 28 页';
  const readPath=(id,ch)=>'read/'+id+(ch?'/'+ch:'');
  const resumePath=id=>progress.get(id)?.offline&&saved.get(id)?.has(progress.get(id).ch)?'local/'+id+'/'+progress.get(id).ch:readPath(id);
  function resumeBox(id,index,list){
    const b=books[id],rec=progress.get(id);
    return h('a',{href:'#'+resumePath(id),class:'resume','aria-label':'继续阅读'+b.title+'，'+chapterText(rec.ch)+pageText(rec.p)},
      pic(id,'panorama',true),div('resume-copy',h('strong',{},b.title),
        h('span','progress-label',chapterText(rec.ch)+' · '+pageText(rec.p)),meter(rec.p),
        h('span','read-pill',icon('play',13,true),'继续阅读')),list.length>1&&h('span','position',String(index+1)+' / '+list.length));
  }
  function card(id,opts={}){
    const b=books[id],rec=progress.get(id);
    const badge=opts.offline&&saved.has(id)?h('span','flag',icon('saved',13),saved.get(id)?.size+' 话'):null;
    const copy=div('caption',h('strong',{title:b.title},b.title),
      small(opts.shelf&&rec?'读至 '+chapterText(rec.ch):opts.search?b.author:b.type+' · '+b.author));
    const book=div('jacket',pic(id),badge);
    if(opts.edit){
      const active=selected.has(id);
      return h('button',{type:'button',class:'book selectable','aria-label':'选择'+b.title,'aria-pressed':String(active),
        onclick:e=>{
          const btn=e.currentTarget;
          if(selected.has(id))selected.delete(id);else selected.add(id);
          btn.setAttribute('aria-pressed',String(selected.has(id)));
          updateSelection();
        }},book,copy,h('span','check',icon('check',16)));
    }
    return h('a',{class:'book',href:'#book/'+id,'aria-label':'查看'+b.title+'详情'},book,copy);
  }
  const grid=(ids,opts={})=>div('books'+(opts.list?' vertical':''),ids.map(id=>card(id,opts)));
  const empty=(title,detail,action=null,ic='book')=>div('empty',icon(ic,32),h('strong',{},title),small(detail),action);
  function home(){
    const list=[...progress.keys()].slice(0,5);
    const hasProgress=showRecent&&list.length;
    const set=[[1,2,3,7,9,11],[5,8,4,6,7,10],[9,10,6,2,1,8]][feed];
    const featured=set.filter(id=>!hasProgress||id!==list[0]);
    const remainder=all.filter(id=>!featured.includes(id)&&(!hasProgress||id!==list[0]));
    const latest=[4,5,6,7,8,9,10,11,0,1,2,3].filter(id=>remainder.includes(id));
    const move=dir=>{const tray=$('.resume-tray');tray.scrollBy({left:dir*($('.resume').offsetWidth+16),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})};
    return [
      div('phone-landing',brand(),div('home-query'),il('recent','阅读历史','recent')),
      h('h1','sr','首页'),
      hasProgress&&h('section','continuation',
        div('wide-tools',section('继续阅读',div('row',lineLink('recent','历史记录'),ib('left','上一部',()=>move(-1)),ib('right','下一部',()=>move(1))))),
        div('resume-tray',list.map(resumeBox))),
      h('section','feature',section('本周精选',button('label-link',null,()=>{feed=(feed+1)%3;refresh();tip('已换一组精选')},icon('refresh',16),'换一批')),
        grid(featured)),
      h('section','latest',section('最新上架',lineLink('new','全部')),grid(latest.slice(0,6))),
      section('按类型找漫画',lineLink('category','全部分类')),
      div('topics',categories().slice(0,4).map(t=>link('list/'+encodeURIComponent(t),'token',t))),
    ];
  }
  const categories=()=>[...new Set(books.map(b=>b.type))];
  const tagged=(t)=>all.filter(id=>[books[id].type,...books[id].tags].includes(t));
  const sortBy=(ids,sort)=>{
    const score=id=>sort==='最多图片'?books[id].count*28:sort==='最多爱心'?(id===0?632:128+id)+(likes.has(id)?1:0):sort==='最多收藏'?(id*9+3)%13:(id*7+2)%13;
    return sort==='最新'?ids:ids.slice().sort((a,b)=>score(b)-score(a));
  };
  const makeToggle=(label,fn)=>button('flat',null,fn,label,icon('down',16));
  const viewToggle=(listMode,toggle)=>ib(listMode?'grid':'list',listMode?'网格视图':'列表视图',toggle);
  function category(){
    const linked=['旅行','奇幻','日常','冒险','推理','校园'];
    return [miniHeader('分类',searchLink()),div('genres',linked.map((t,i)=>
      link('list/'+encodeURIComponent(t),'genre',h('strong',{},t),icon('right',16),pic([0,1,4,2,7,6][i])))),
      section('分类排行',lineLink('rank','本站人气')),
      tabs(['最新','最多爱心','总排行'],categoryOrder,v=>{categoryOrder=v;refresh()}),
      grid(sortBy(all,categoryOrder))];
  }
  const subhead=(title,parent='home',...actions)=>div('subhead',backButton(parent),h('h1',{},title),div('row',...actions));
  function collection(){
    const latest=route==='new',rank=route==='rank';
    const ids=latest?[4,5,6,7,8,9,10,11,0,1,2,3]:rank?sortBy(all,'总排行'):sortBy(tagged(arg),categoryOrder);
    return [subhead(latest?'最新上架':rank?'本站人气榜':arg,latest?'home':'category',searchLink()),
      !latest&&!rank&&tabs(['最新','最多爱心','总排行'],categoryOrder,v=>{categoryOrder=v;refresh()}),
      rank?div('list',ids.map((id,i)=>link('book/'+id,'rank-item',h('b',{},String(i+1).padStart(2,'0')),pic(id),
        div('item-core',h('strong',{},books[id].title),small(books[id].type+' · '+books[id].author)),icon('right',17)))):grid(ids)];
  }
  function week(){
    const periods=['本期','上期','往期'];
    const ids=all.filter(i=>i%2===(weekType==='新作'?1:0));
    const cut=periods.indexOf(weekPeriod)*2;
    return [miniHeader('每周必看',searchLink()),div('filter-row',tabs(['新作','连载'],weekType,v=>{weekType=v;refresh()}),
      makeToggle(weekPeriod,()=>choose('选择期数',periods,weekPeriod,v=>{weekPeriod=v;refresh()}))),
      grid(ids.slice(cut).concat(ids.slice(0,cut)))];
  }
  function exclude(){
    const draft=new Set(filterOff);
    showSheet('排除标签',h('p','explain','本次搜索不显示包含这些标签的作品。'),
      div('topics',categories().map(c=>h('button',{type:'button',class:'token','aria-pressed':String(draft.has(c)),onclick:e=>{
        if(draft.has(c))draft.delete(c);else draft.add(c);
        e.currentTarget.setAttribute('aria-pressed',String(draft.has(c)));
      }},c))),div('buttons',button('sub',null,()=>{filterOff=[];dismiss();refresh()},'重置'),
        button('primary',null,()=>{filterOff=[...draft];dismiss();refresh(true)},'应用')));
  }
  function search(){
    const q=arg.trim(),term=q.toLowerCase();
    const results=sortBy(all.filter(i=>{
      const b=books[i];
      return ([b.title,b.author,b.type,...b.tags].some(v=>v.toLowerCase().includes(term))||String(100+i)===term)
        &&!filterOff.some(v=>[b.type,...b.tags].includes(v));
    }),order);
    const sortButton=makeToggle(order,()=>choose('排序',['最新','最多收藏','最多图片','最多爱心'],order,v=>{order=v;refresh(true)}));
    const excludeButton=button('flat'+(filterOff.length?' on':''),null,exclude,icon('filters',17),'排除标签'+(filterOff.length?' · '+filterOff.length:''));
    const history=searchHistory.length&&showRecent?[
      section('最近搜索',button('flat','清除搜索历史',()=>confirm('清除搜索历史','仅移除原型里的搜索记录。','清除',()=>{searchHistory=[];refresh()},true),icon('remove',18))),
      div('topics',searchHistory.map(t=>button('token',null,()=>submitSearch(t),t)))]:[];
    return [div('search-title',backButton(),div('phone-query'),h('h1','wide-only',q?'“'+q+'” 的搜索结果':'搜索')),
      q?[div('filter-row',div('row',sortButton,excludeButton),div('row results-tools',small(results.length+' 部'),viewToggle(resultsList,()=>{resultsList=!resultsList;refresh()}))),
        filterOff.length>0&&div('topics exclusions',filterOff.map(t=>button('token','恢复显示'+t,()=>{filterOff=filterOff.filter(x=>x!==t);refresh()},'不看 '+t,icon('close',14)))),
        results.length?grid(results,{search:true,list:resultsList}):empty('没有找到匹配作品',filterOff.length?'试试放宽排除条件':'试试其他书名、作者或编号',
          filterOff.length?button('sub',null,()=>{filterOff=[];refresh()},'清除排除条件'):link('category','sub','去分类看看'),'search')]:
        [...history,section('按类型找',excludeButton),div('topics',categories().map(t=>button('token',null,()=>submitSearch(t),t)))]];
  }
  const stateButton=(kind,ic,text,active,action)=>h('button',{type:'button',class:kind,'aria-pressed':String(active),onclick:action},icon(ic,21,active&&ic==='star'),text);
  function detail(){
    const id=bookId(arg),b=books[id],rec=progress.get(id),savedNow=saved.get(id)?.has(rec?.ch||1);
    function changeFav(){
      if(fav.has(id))confirm('取消收藏？','仅从演示书架移除《'+b.title+'》，阅读进度和离线样本不变。','取消收藏',()=>{fav.delete(id);folders.delete(id);refresh();tip('已从书架移除')},true);
      else {fav.add(id);refresh();tip('已加入书架')}
    }
    function options(){
      const liked=likes.has(id);
      showSheet(b.title,
        button('line-option',null,()=>{dismiss();go('read/'+id+'/1/start')},'从头阅读',icon('book',20)),
        button('line-option',null,()=>{dismiss();if(liked)likes.delete(id);else likes.add(id);refresh();tip(liked?'已取消喜欢':'已喜欢')},liked?'取消喜欢':'喜欢',icon('heart',20,liked)),
        button('line-option',null,()=>cacheBook(id,rec?.ch||1),'选择离线章节',icon('download',20)),
        link('offline','line-option','离线书架',icon('right',18)));
    }
    return [
      subhead('作品详情','home',ib('more','更多作品操作',options)),
      div('details',
        h('section','book-summary',
          div('hero',pic(id,'big-cover'),div('summary-text',h('h2',{},b.title),
            link('search/'+encodeURIComponent(b.author),'author',b.author,icon('right',14)),
            small(b.type+'　·　全 '+b.count+' 话'),
            div('inline-stats',icon('eye',16),id===0?'13.6 万':(id+2)+'.3 万',icon('heart',16,likes.has(id)),(id===0?632:128+id)+(likes.has(id)?1:0)))),
          div('book-actions',link(readPath(id),'primary start',icon('play',15,true),rec?'续读 · '+rec.ch+' '+unit+' 第 '+rec.p+' 页':'开始阅读'),
            stateButton('compact','star',fav.has(id)?'已收藏':'收藏',fav.has(id),changeFav),
            button('compact',null,()=>cacheBook(id,rec?.ch||1),icon(savedNow?'saved':'download'),savedNow?'本话离线':'离线')),
          h('p','intro',b.intro),
          div('tags',b.tags.map(t=>link('search/'+encodeURIComponent(t),'label-link',t)))),
        h('section','directory',chapters(id,rec?.ch||0,false))),
      h('section','related',section('相似作品'),grid(all.filter(n=>n!==id).slice(0,6))),
    ];
  }
  const blockLabel=(i,count)=>descending?Math.max(1,count-(i+1)*24+1)+' – '+(count-i*24)+' 话':(i*24+1)+' – '+Math.min(count,(i+1)*24)+' 话';
  const segment=(ch,count)=>Math.floor((descending?count-ch:ch-1)/24);
  function chapters(id,current,inSheet){
    const b=books[id],count=b.count,blocks=Math.ceil(count/24);
    chapterBlock=clamp(chapterBlock,blocks-1);
    const redraw=()=>{if(inSheet)readerContents(id,current);else refresh()};
    const range=h('select',{'aria-label':'选择章节范围',onchange:e=>{chapterBlock=Number(e.target.value);redraw()}},
      Array.from({length:blocks},(_,i)=>h('option',{value:i,selected:i===chapterBlock},blockLabel(i,count))));
    let ns=Array.from({length:Math.min(24,count-24*chapterBlock)},(_,i)=>i+1+chapterBlock*24);
    if(descending)ns=ns.map(n=>count-n+1);
    const entries=ns.map(n=>{
      const active=current===n;
      const inner=[h('span',{},chapterList?chapterText(n)+'　'+episode(id,n):String(n)),active&&icon('book',14)];
      const attrs={class:'ep','aria-label':chapterText(n)+' · '+episode(id,n),'aria-current':active?'step':null,title:episode(id,n)};
      return inSheet?h('button',{...attrs,type:'button',disabled:activeReader.offline&&!saved.get(id)?.has(n),onclick:()=>{dismiss();if(n!==current)moveChapter(n)}},inner):
        h('a',{...attrs,href:'#'+readPath(id,n)},inner);
    });
    const locate=button('flat locate',null,()=>{chapterBlock=segment(current,count);redraw();
      const target=$('.ep[aria-current]',inSheet?sheet:root);
      target?.focus({preventScroll:true});
      if(target){
        const r=target.getBoundingClientRect();
        if(inSheet){const scroller=$('.sheet-body'),a=scroller.getBoundingClientRect();if(r.bottom>a.bottom||r.top<a.top)scroller.scrollTop+=r.top-a.top-60}
        else if(r.bottom>innerHeight-75||r.top<65)target.scrollIntoView({block:'center'});
      }
    },icon('recent',16),'定位');
    return div('chapter-content',
      div('section-head',inSheet?h('strong',{},b.title):h('h2',{},'目录',small('共 '+count+' 话')),
        div('row',
          button('flat',null,()=>{descending=!descending;chapterBlock=0;redraw()},icon('sort',16),descending?'倒序':'正序'),
          ib(chapterList?'grid':'list',chapterList?'切为数字网格':'显示章节名称',()=>{chapterList=!chapterList;redraw()}))),
      blocks>1&&div('range-row',
        h('button',{type:'button',class:'icon','aria-label':'上一组',disabled:!chapterBlock,onclick:()=>{chapterBlock--;redraw()}},icon('left',17)),
        range,
        h('button',{type:'button',class:'icon','aria-label':'下一组',disabled:chapterBlock===blocks-1,onclick:()=>{chapterBlock++;redraw()}},icon('right',17)),
        current>0&&locate),
      div(chapterList?'episodes names':'episodes',entries),
      current>0&&div('footnote',icon('book',16),chapterText(current)+' · '+episode(id,current)+'　'+pageText(progress.get(id)?.p||1)));
  }
  function cacheBook(id,current){
    const picked=new Set();
    const b=books[id],available=saved.get(id)||new Set();
    const group=chapterBlock;
    const send=button('primary full',null,()=>{
      for(const n of picked)available.add(n);
      saved.set(id,available);
      dismiss();refresh();
      tip('已在原型中标记离线，未下载文件');
    },'选择章节');
    send.disabled=true;
    const ids=Array.from({length:Math.min(24,b.count-group*24)},(_,i)=>descending?b.count-group*24-i:1+group*24+i);
    const choices=ids.map(n=>h('button',{class:'ep',type:'button',disabled:available.has(n),'aria-pressed':'false',
      'aria-label':chapterText(n)+(available.has(n)?'已离线':''),onclick:e=>{
        if(picked.has(n))picked.delete(n);else picked.add(n);
        e.currentTarget.setAttribute('aria-pressed',String(picked.has(n)));
        send.disabled=!picked.size;
        send.textContent=picked.size?'加入离线书架 · '+picked.size+' 话':'选择章节';
      }},n,available.has(n)&&icon('check',13)));
    showSheet('选择离线章节',div('row space',h('strong',{},b.title),lineLink('offline','查看离线书架')),
      h('p','explain',blockLabel(group,b.count)+' · 已打勾的章节可离线阅读。仅演示选择流程，不保存文件。'),
      div('episodes',choices),send);
  }

  let activeReader;
  function readerContents(id,current){
    const find=h('input',{type:'search','aria-label':'查找章节',placeholder:'章节名称或序号',autocomplete:'off'});
    const list=div('matches');
    const currentList=chapters(id,current,true);
    find.oninput=()=>{
      const term=find.value.trim();
      currentList.hidden=!!term;
      list.replaceChildren();
      if(!term)return;
      const ns=Array.from({length:books[id].count},(_,i)=>i+1).filter(n=>
        (!activeReader.offline||saved.get(id)?.has(n))&&(/^\d+$/.test(term)?n===Number(term):episode(id,n).includes(term)));
      list.append(...ns.map(n=>button('line-option'+(n===current?' on':''),null,()=>{
        dismiss();if(n!==current)moveChapter(n);
      },chapterText(n)+' · '+episode(id,n),icon('right',16))));
      if(!ns.length)list.append(h('p','explain','无匹配的可读章节'));
    };
    showSheet('章节目录',div('field',icon('search',18),find),list,currentList);
  }
  // 原型正文只复用四张本地分镜。按固定比例占位，实际图片只挂载在当前页附近。
  let scrollMode=true;
  function buildFlow(host){
    const {id,ch,offline}=activeReader;
    const next=ch<books[id].count&&(!offline||saved.get(id)?.has(ch+1));
    const end=h('section','chapter-end',
      h('p',{},(offline?'本机 · ':'')+chapterText(ch)+' 已读完'),
      div('buttons',
        button('sub',null,()=>back(offline?'offline':'book/'+id),'返回'),
        next?button('primary',null,()=>{moveChapter(ch+1);$('#content').focus({preventScroll:true})},'下一话 · '+(ch+1),icon('right',16)):
          button('primary',null,()=>readerContents(id,ch),'选其他章节')));
    host.replaceChildren(...Array.from({length:28},()=>div('frame-box')),end);
    host.onscroll=()=>{
      if(!host.isConnected||!activeReader?.scroll)return;
      const last=host.scrollHeight-host.scrollTop-host.clientHeight<2;
      const h=host.firstElementChild.getBoundingClientRect().height;
      if(!h)return;
      const unit=(host.scrollTop+host.clientHeight*.5)/h;
      const p=last?28:clamp(Math.floor(unit)+1,28,1);
      activeReader.edge=last;
      activeReader.offset=clamp(unit-p+1,1);
      activeReader.p=p;
      record(id,ch,p);
      refreshReader(false);
    };
  }
  function flowPosition(){
    const host=$('.tap-surface');
    if(!host||!activeReader?.scroll)return;
    const {p,edge,offset}=activeReader;
    const row=host.firstElementChild;
    if(!row)return;
    host.scrollTop=edge?host.scrollHeight:Math.max(0,(p-1+offset)*row.getBoundingClientRect().height-host.clientHeight/2);
  }
  window.addEventListener('resize',flowPosition);
  function jumpPage(n){
    if(!activeReader)return;
    const {id,ch}=activeReader;
    activeReader.p=n;activeReader.offset=.5;activeReader.edge=n===28;
    record(id,ch,n);refreshReader(true);
  }
  function paintPanels(jump){
    const {id,ch,p,scroll,edge}=activeReader;
    const host=$('.tap-surface');
    const key=[id,ch,scroll].join();
    if(host.dataset.key!==key){
      host.dataset.key=key;
      host.classList.toggle('flow',scroll);
      host.onscroll=null;
      host.style.setProperty('--brightness',brightness+'%');
      if(scroll)buildFlow(host);else host.replaceChildren(h('img',{class:'comic-frame',draggable:'false'}));
      jump=true;
    }
    const describe=n=>books[id].title+' · '+chapterText(ch)+'，第 '+n+' 页（原创示意分镜）';
    if(scroll){
      for(const [i,box] of host.querySelectorAll('.frame-box').entries()){
        if(Math.abs(p-i-1)>2){
          if(box.firstChild)box.replaceChildren();
        }else if(!box.firstChild){
          box.append(h('img',{class:'comic-frame',draggable:'false',src:uri(comic(id,i+1)),alt:describe(i+1)}));
        }
      }
      $('.chapter-end').inert=controls;
      if(jump)flowPosition();
    }else if(host.firstElementChild.dataset.page!==String(p)){
      const img=host.firstElementChild;
      img.src=uri(comic(id,p));img.alt=describe(p);img.dataset.page=p;
    }
    $('.counter').hidden=scroll&&edge;
  }
  function readerPrefs(){
    const lamp=h('input',{type:'range',min:35,max:100,value:brightness,'aria-label':'阅读亮度'});
    const amount=h('span','meta',brightness+'%');
    lamp.oninput=()=>{brightness=Number(lamp.value);amount.textContent=brightness+'%';$('.tap-surface')?.style.setProperty('--brightness',brightness+'%')};
    showSheet('阅读设置',div('line-option','亮度',amount),lamp,div('line-option','阅读方式'),
      tabs(['连续滚动','单页翻阅'],activeReader.scroll?'连续滚动':'单页翻阅',v=>{
        scrollMode=v==='连续滚动';activeReader.scroll=scrollMode;refreshReader(true);readerPrefs();
      }),
      !activeReader.scroll&&div('line-option','翻页方向'),
      !activeReader.scroll&&tabs(['向右翻页','向左翻页'],direction,v=>{direction=v;readerPrefs()}),
      h('p','explain',(activeReader.scroll?'上下滚动，轻点画面显示工具。':'轻点中间显示工具，左右轻点或滑动翻页。')+'原型用少量分镜重复演示。'));
  }
  function record(id,ch,p){
    const entries=[[id,{ch,p,offline:!!activeReader?.offline,offset:activeReader?.offset??.5,edge:!!activeReader?.edge}],...[...progress].filter(([n])=>n!==id)];
    progress.clear();for(const pair of entries)progress.set(...pair);
  }
  function moveChapter(ch,fromEnd=false){
    if(!activeReader)return;
    const {id,offline}=activeReader;
    if(ch<1||ch>books[id].count)return;
    if(offline&&!saved.get(id)?.has(ch)){
      tip('这话未离线，返回离线书架选择');return;
    }
    activeReader.ch=ch;activeReader.p=fromEnd?28:1;activeReader.edge=fromEnd;activeReader.offset=.5;
    chapterBlock=segment(ch,books[id].count);
    record(id,ch,activeReader.p);refreshReader();
  }
  function flip(step){
    if(!activeReader)return;
    const {id,ch,p}=activeReader;
    if(p+step<1||p+step>28){
      const next=p+step>28;
      if((next&&ch>=books[id].count)||(!next&&ch===1)){tip(next?'已到最后一话':'已是第一话');return}
      confirm(next?'本话读完了':'已到本话开头',chapterText(ch+(next?1:-1)),next?'下一话':'上一话',()=>moveChapter(ch+(next?1:-1),!next));
      return;
    }
    jumpPage(p+step);
  }
  function refreshReader(jump=false){
    const {id,p,ch,offline}=activeReader;
    paintPanels(jump);
    $('.reader-title').textContent=(offline?'离线 · ':'')+books[id].title+' · '+chapterText(ch);
    $('.range-num').textContent=p+' / 28';
    $('.counter').textContent=p+' / 28';
    $('.scrub').value=p;
    $('.prev').disabled=ch===1||(offline&&!saved.get(id)?.has(ch-1));
    $('.next').disabled=ch===books[id].count||(offline&&!saved.get(id)?.has(ch+1));
    $('.reader').classList.toggle('open',controls);
    $('.reader-head').inert=$('.reader-foot').inert=!controls;
    $('.reader-fab').hidden=controls;
  }
  function showTools(on){
    controls=on;refreshReader();
    $(on?'.reader-head button':'.reader-fab').focus({preventScroll:true});
  }
  function reader(){
    const [part,num,source]=arg.split('/');
    const id=bookId(part),rec=progress.get(id),offline=route.startsWith('local');
    let ch=Number.isInteger(Number(num))&&Number(num)>0?clamp(num,books[id].count,1):rec?.ch||1;
    if(offline&&!saved.get(id)?.has(ch))ch=Array.from(saved.get(id)||[])[0];
    if(!ch)return h('main',{id:'content',tabindex:'-1'},empty('本机没有这一话','请选择已完成的离线章节',link('offline','primary','离线书架')));
    const resume=source!=='start'&&rec?.ch===ch;
    const end=route==='localend',p=end?28:resume?rec.p:1;
    const scroll=end||(!['tools','localtools','localpage'].includes(route)&&scrollMode);
    activeReader={id,p,ch,offline,scroll,edge:end||!!(resume&&rec.edge),offset:resume?(rec.offset??.5):.5};
    record(id,ch,p);
    chapterBlock=segment(ch,books[id].count);
    const exit=()=>back(offline?'offline':'book/'+id);
    const pad=div('tap-surface');
    let start;
    pad.onpointerdown=e=>{if(e.isPrimary&&!e.target.closest('a,button'))start=[e.clientX,e.clientY]};
    pad.onpointercancel=()=>{start=null};
    pad.onpointerup=e=>{
      if(!activeReader||!start||!e.isPrimary||e.button!==0)return;
      const dx=e.clientX-start[0],dy=e.clientY-start[1];start=null;
      if(activeReader.scroll){if(Math.abs(dx)<10&&Math.abs(dy)<10)showTools(!controls);return}
      if(Math.abs(dy)>Math.max(24,Math.abs(dx)))return;
      const side=Math.abs(dx)>42?-Math.sign(dx):e.clientX<innerWidth*.32?-1:e.clientX>innerWidth*.68?1:0;
      if(side)flip((direction==='向右翻页'?1:-1)*side);
      else showTools(!controls);
    };
    const slider=h('input',{class:'scrub',type:'range',min:1,max:28,value:p,'aria-label':'跳转页码',
      oninput:e=>{$('.range-num').textContent=e.target.value+' / 28'},
      onchange:e=>jumpPage(Number(e.target.value))});
    const item=(key,label,fn)=>button('reader-act '+key,null,fn,icon(key,20),label);
    return h('main',{class:'reader',id:'content',tabindex:'-1'},
      pad,div('reader-head',ib('back','退出阅读器',exit),h('h1','reader-title'),ib('close','隐藏工具栏',()=>showTools(false))),
      h('span','counter'),button('reader-fab icon','显示阅读工具栏',()=>showTools(true),icon('list')),
      div('reader-foot',div('scrub-row',slider,h('span','range-num')),
        div('reader-actions',item('prev','上一话',()=>moveChapter(activeReader.ch-1,true)),item('list','目录',()=>readerContents(id,activeReader.ch)),
          item('filters','设置',readerPrefs),item('next','下一话',()=>moveChapter(activeReader.ch+1)))));
  }
  function filtered(){
    const term=shelfTerm.trim().toLowerCase();
    const ids=[...fav].filter(id=>(shelfFolder==='全部'||(folders.get(id)||'未分组')===shelfFolder)&&
      [books[id].title,books[id].author,...books[id].tags].some(k=>k.toLowerCase().includes(term)));
    return shelfSort==='更新时间'?ids.sort((a,b)=>a-b):ids.reverse();
  }
  function findSaved(){
    const field=h('input',{type:'search',value:shelfTerm,placeholder:'作品名、作者或标签','aria-label':'搜索收藏',maxlength:60});
    showSheet('在收藏中查找',h('form',{onsubmit:e=>{e.preventDefault();shelfTerm=field.value.trim();dismiss();refresh(true)}},
      div('field',icon('search',17),field),h('p','explain','仅搜索已加载的 '+fav.size+' 部收藏。'),
      h('button',{type:'submit',class:'primary full'},'查看结果')));
    if(wide.matches)field.focus();
  }
  function updateSelection(){
    const count=selected.size,ids=filtered();
    $('.selection-total').textContent='已选 '+count+' 项';
    $('.select-all').textContent=count===ids.length&&count>0?'取消全选':'选择当前';
    $('.select-all').disabled=!ids.length;
    for(const btn of document.querySelectorAll('.bulk button:not(.select-all)'))btn.disabled=!count;
    for(const [i,btn] of document.querySelectorAll('.selectable').entries())btn.setAttribute('aria-pressed',String(selected.has(ids[i])));
  }
  function bulkBar(){
    return div('bulk',button('flat select-all',null,()=>{const ids=filtered();selected=selected.size===ids.length?new Set():new Set(ids);updateSelection()},'选择当前'),
      div('row',
        button('sub',null,()=>choose('将 '+selected.size+' 部作品移至',['想看','未分组'],null,v=>{
          for(const id of selected)if(v==='未分组')folders.delete(id);else folders.set(id,v);
          selected.clear();refresh();tip('已更改演示分组');
        }),'移动'),
        button('negative',null,()=>{
          const ids=[...selected];
          confirm('取消收藏这 '+ids.length+' 部？','将从演示收藏中移除，保留本机历史与离线章节。','确认移除',()=>{
            for(const id of ids){fav.delete(id);folders.delete(id)}
            selected.clear();refresh();tip('已移除 '+ids.length+' 部');
          },true);
        },'取消收藏')));
  }
  function shelf(){
    const editing=route==='manage',isFav=route==='shelf'||editing;
    const toggle=()=>{listMode=!listMode;refresh()};
    const done=()=>{if(history.state?.depth)history.back();else go('shelf',true)};
    const libraryHead=div('library-head',h('h1',{},editing?h('span',{class:'selection-total',role:'status','aria-live':'polite'},'已选 0 项'):'书架'),
      div('row',isFav&&!editing&&ib('search','查找收藏',findSaved),isFav&&button('flat',null,editing?done:()=>go('manage'),editing?'完成':'管理')));
    const tabs=div('tabs shelf-tabs',[['shelf','收藏'],['recent','历史'],['offline','离线']].map(([to,name])=>
      h('a',{href:'#'+to,'aria-current':(to==='shelf'?isFav:route===to)?'page':null,
        'aria-disabled':editing?'true':null,tabindex:editing?'-1':null},name)));
    const filters=div('shelf-filter',button('flat',null,()=>choose('收藏夹',['全部','想看','未分组'],shelfFolder,v=>{shelfFolder=v;refresh(true)}),
      icon('folder',17),shelfFolder,icon('down',14)),
      div('row',makeToggle(shelfSort,()=>choose('排序',['更新时间','收藏时间'],shelfSort,v=>{shelfSort=v;refresh(true)})),
        viewToggle(listMode,toggle)));
    if(editing)for(const btn of filters.querySelectorAll('button'))btn.disabled=true;
    const ids=filtered();
    return [libraryHead,tabs,isFav?[
      filters,shelfTerm&&div('topics exclusions',editing?h('span','token',shelfTerm):button('token','取消收藏搜索',()=>{shelfTerm='';refresh(true)},shelfTerm,icon('close',14))),
      ids.length?grid(ids,{shelf:true,edit:editing,list:listMode,offline:true}):
        empty('没有匹配的收藏',editing?'完成管理后可切换分组':'试试其他分组或名称',!editing&&button('sub',null,()=>{shelfTerm='';shelfFolder='全部';refresh()},'显示全部收藏')),
      editing&&bulkBar()]:route==='recent'?recent():offline()];
  }
  function recent(){
    return [
      div('filter-row',h('div',{class:'history-source',role:'group','aria-label':'历史来源'},['本机','账号'].map(origin=>
        h('button',{type:'button','aria-pressed':String(recentScope===origin),onclick:()=>{recentScope=origin;refresh(true)}},origin+'历史'))),
        small(recentScope==='本机'?progress.size+' 部':'独立记录')),
      recentScope==='本机'?progress.size?div('list',Array.from(progress,([id,rec])=>
        div('entry',link('book/'+id,'item-cover',pic(id),h('span','sr',books[id].title+'详情')),
          link(resumePath(id),'item-core',h('strong',{},books[id].title),small(chapterText(rec.ch)+' · '+pageText(rec.p)),meter(rec.p)),
          link(resumePath(id),'sub','续读'),
          ib('more','管理'+books[id].title+'记录',()=>confirm('删除本机阅读记录？','仅移除《'+books[id].title+'》的演示记录，不影响账号或离线。','删除记录',()=>{
            progress.delete(id);refresh();tip('已移除本机记录');
          },true))))):empty('还没有本机记录','读过的作品会显示在这里。',link('home','sub','去首页')):empty('暂无账号历史','账号历史与本机记录分开管理。',button('sub',null,()=>{recentScope='本机';refresh()},'查看本机历史'))];
  }
  let failed=true;
  function offline(){
    return [div('filter-row',h('strong',{},'本机可读'),small(saved.size+' 部')),
      div('list',[...saved].map(([id,chapters])=>{
        const rec=progress.get(id),n=chapters.has(rec?.ch)?rec.ch:[...chapters][0];
        return div('entry',link('book/'+id,'item-cover',pic(id),h('span','sr',books[id].title+'详情')),
          link('local/'+id+'/'+n,'item-core',h('strong',{},books[id].title),small(chapters.size+' 话可读 · '+chapterText(n))),
          link('local/'+id+'/'+n,'sub','阅读'),
          ib('more','管理'+books[id].title+'下载',()=>showSheet(books[id].title,
            [...chapters].sort((a,b)=>a-b).map(c=>link('local/'+id+'/'+c,'line-option',chapterText(c)+' · '+episode(id,c),icon('book',18))),
            button('line-option danger',null,()=>confirm('删除本机离线内容？','《'+books[id].title+'》的 '+chapters.size+' 话将从演示书架移除。收藏与历史不变。','删除离线内容',()=>{
              saved.delete(id);refresh();tip('已删除离线样本');
            },true),'删除本机离线内容',icon('remove',18)))));
      })),!saved.size&&empty('还没有离线内容','在作品详情中选择离线章节。',link('home','sub','去选书')),
      failed&&div('pending',h('h2',{},'待处理'),div('entry',icon('alert',22),
        div('item-core',h('strong',{},'青苔与信使'),small('第 4 话 · 下载中断')),
        button('sub',null,()=>{failed=false;const set=saved.get(2)||new Set();set.add(4);saved.set(2,set);refresh();tip('重试成功（模拟）')},'重试'))),
      h('p','explain','此处演示分组与恢复流程，不读取或下载真实文件。')];
  }
  function me(){
    const setting=(ic,label,value,fn)=>button('line-option',null,fn,div('row',icon(ic,20),label),div('row',small(value),icon('right',16)));
    return [miniHeader('我的'),div('pref-grid',
      div('person',div('avatar','青'),div('item-core',h('strong',{},'青川'),small('本地演示 · 不连接账号')),
        div('personal-stats',link('shelf','metric',h('b',{},fav.size),'收藏'),link('recent/local','metric',h('b',{},progress.size),'本机历史'),link('offline','metric',h('b',{},saved.size),'离线'))),
      div('preferences',h('h2',{},'阅读与外观'),
        setting('sun','外观',{auto:'跟随系统',dark:'深色',light:'浅色'}[theme],()=>choose('外观',['跟随系统','浅色','深色'],{auto:'跟随系统',dark:'深色',light:'浅色'}[theme],v=>{theme=({'跟随系统':'auto','浅色':'light','深色':'dark'})[v];paint();refresh()})),
        setting('book','翻页方向',direction,()=>choose('翻页方向',['向右翻页','向左翻页'],direction,v=>{direction=v;refresh()})),
        h('h2',{},'内容与隐私'),
        h('button',{type:'button',class:'line-option',role:'switch','aria-checked':String(showRecent),onclick:()=>{showRecent=!showRecent;refresh()}},
          div('row',icon('recent',20),'显示续读与最近搜索'),h('span','switch')),
        h('p','explain','关闭后首页和搜索不再展示记录，仍可从书架查看历史。'),
        h('h2',{},'本机数据'),
        link('offline','line-option',div('row',icon('download',20),'离线内容与任务'),div('row',small(saved.size+' 部'),icon('right',16))),
        button('line-option',null,()=>confirm('重置演示？','恢复示例进度、主题和书架，不影响真实网站。','重置',()=>location.reload()),div('row',icon('refresh',20),'重置原型'),icon('right',16)),
        h('a',{href:'review.html',class:'line-option'},div('row',icon('grid',20),'查看改版对照'),icon('right',16))))];
  }
  function render(form){
    const isReader=['read','tools','local','localtools','localpage','localend'].includes(route);
    activeReader=null;
    document.body.classList.toggle('reading',isReader);
    document.body.classList.toggle('edit',route==='manage');
    if(isReader){
      root.replaceChildren(reader());
      if(activeReader)refreshReader();
    }else{
      const views={home,category,week,list:collection,new:collection,rank:collection,search,book:detail,shelf,offline:shelf,recent:shelf,manage:shelf,me,appearance:me};
      const view=Object.hasOwn(views,route)?views[route]:home;
      root.replaceChildren(header(),h('main',{id:'content',class:'page '+(view.name||''),tabindex:'-1'},view()),nav('dock'));
      $('.query-slot').append(form||searchForm());
      placeInput();
      if(route==='manage')updateSelection();
    }
    document.title=($('h1')?.textContent||'阅读')+' · JM Web 交互原型';
  }
  function placeInput(){
    const form=$('.query');
    if(!form)return;
    const dest=wide.matches?$('.query-slot'):$('.phone-query')||$('.home-query')||$('.query-slot');
    if(dest&&dest!==form.parentElement)dest.append(form);
  }
  wide.addEventListener('change',placeInput);
  document.addEventListener('click',e=>{
    const a=e.target.closest('a[href^="#"]');
    if(!a||e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey||e.button!==0)return;
    e.preventDefault();
    if(a.getAttribute('aria-disabled')==='true')return;
    if(a.classList.contains('skip')){$('#content')?.focus();return}
    const dest=a.getAttribute('href').slice(1);
    go(dest);
  });
  document.addEventListener('keydown',e=>{
    if(e.isComposing||e.keyCode===229||e.metaKey||e.ctrlKey||e.altKey||sheet.open)return;
    if(e.target.closest('input,select,textarea'))return;
    if(activeReader){
      if(e.key==='Escape'){if(controls)showTools(false);else back(activeReader.offline?'offline':'book/'+activeReader.id);return}
      if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();flip((e.key==='ArrowRight'?1:-1)*(direction==='向右翻页'?1:-1))}
      if(activeReader.scroll&&(e.key==='Home'||e.key==='End')){e.preventDefault();jumpPage(e.key==='Home'?1:28)}
      if(e.key==='PageDown'||e.key==='PageUp'||(e.key===' '&&!e.target.closest('button,a'))){
        e.preventDefault();
        const step=e.key==='PageUp'?-1:1;
        if(activeReader.scroll){const host=$('.tap-surface');host.scrollTop+=step*host.clientHeight*.85}
        else flip(step);
      }
    }else if(e.key==='/'&&(wide.matches||route==='search'||route==='home')){
      e.preventDefault();$('.query input')?.focus();
    }else if(e.key==='Escape'&&route==='manage')$('.library-head button')?.click();
  });
  if('scrollRestoration' in history)history.scrollRestoration='manual';
  window.addEventListener('popstate',e=>openPage(e.state,true));
  history.replaceState({session,serial:0,depth:0},'',location.href);
  paint();openPage(history.state);
})();
