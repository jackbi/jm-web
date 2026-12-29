/* 演示用原创矢量书封和分镜。只依赖下方固定样本，浏览器直接打开即可。 */
'use strict';
const JMArt = (() => {
  const books = [
    ['海风和车站','青川工作室','日常','一张来自远方的明信片，让岛上的列车再次出发。','旅行 夏日 海边 友情',158],
    ['今天的星图','小满','奇幻','天文社最后一个夏天，他们决定找回那颗消失的星星。','校园 星空 友情',63],
    ['青苔与信使','山野','冒险','穿过长满青苔的树林，信使第一次收到了寄给自己的信。','旅行 森林 奇幻',28],
    ['向北，去见山','北岛','旅行','带着一部老相机，在秋天来临以前和山顶的朋友重逢。','冒险 日常',36],
    ['猫的日记','有鱼','日常','住在窗台上的房客，总在午后偷偷写日记。','生活 猫 治愈',15],
    ['深海电台','一禾','奇幻','调到无人收听的频道，有只蓝鲸在远方唱歌。','旅行 海边 冒险',96],
    ['春日来信','木木','校园','在春天结束之前，把藏在课桌里的回信送到。','日常 青春',47],
    ['雨巷零点','言川','推理','每逢雨夜，巷子尽头就会多出一家只开一分钟的小店。','都市 日常',44],
    ['盛夏纪行','风町','旅行','去看一片没有边际的向日葵田。','夏日 校园',22],
    ['轨道之外','陈序','冒险','星际列车抵达终点站，一封遥远的求救信号刚刚到达。','旅行 星空 奇幻',120],
    ['风起小镇','叶初','日常','小镇的风车又开始转了。','旅行 治愈',55],
    ['山茶旅社','原野','推理','客人走了，墙上的合照却多出一个人。','旅行 森林',8],
  ].map(([title, author, type, intro, tags, count], id) =>
    ({ id, title, author, type, intro, tags: tags.split(' '), count }));
  const chapterNames = ['渡口','远方的信','恰好是晴天','迎风','雨停之后','山谷回声','夏日列车','告别','归途','海的那边','初雪','月台'];
  const episode = (id, n) => id === 0 && n === 91 ? '风从海上来' : chapterNames[(n + id + 1) % chapterNames.length];
  const initial = [[0,91,8],[3,22,16],[1,6,12],[6,14,4],[5,13,23]];
  const row = (n, fn) => Array.from({length:n}, (_,i)=>fn(i)).join('');
  const fract = n => n-Math.floor(n);
  const rnd = i => fract(Math.sin(58.74*i+9.3)*8271.23);
  const sky = (a,b,c=b,step=65) => '<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="'+a+'"/><stop offset="'+step+'%" stop-color="'+b+'"/><stop offset="1" stop-color="'+c+'"/></linearGradient></defs><rect width="300" height="400" fill="url(#sky)"/>';
  const dot = (x,y,r,c,a=1) => '<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+c+'" opacity="'+a+'"/>';
  const path = (d,c,a=1) => '<path d="'+d+'" fill="'+c+'" opacity="'+a+'"/>';
  const line = (d,c,w=1,a=1) => '<path d="'+d+'" fill="none" stroke="'+c+'" stroke-width="'+w+'" opacity="'+a+'"/>';
  const group = (x,y,s,art,rot=0) => '<g transform="translate('+x+' '+y+') rotate('+rot+') scale('+s+')">'+art+'</g>';
  const rect = (x,y,w,h,c,r=0) => '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+c+'"/>';
  const flare = (x,y,size,c='#fff')=>group(x,y,size,path('M0-13Q1-1 8 0Q1 1 0 13Q-1 1-8 0Q-1-1 0-13Z',c));
  const clouds = (x,y,s,c='#fffce9',a=1) => group(x,y,s,'<g opacity="'+a+'">'+path('M-4 4Q-6-5 9-6Q8-21 19-20Q22-34 37-28C40-51 62-40 63-29Q82-34 87-14Q96-15 96-8Q115-7 122 1L136 6L-29 7Z',c)+line('M-48 11H23m5 0h19m17 0h44m-40 5h63',c,1.7)+'</g>');
  const birds = (x,y,s=1,c='#18364c') => group(x,y,s,line('M0 0q9-4 14 2q3-8 13-9M20 14q5-3 10 0q5-5 10-4M45-6q4-3 8 0q2-5 7-5',c,1.8));
  const stars = (n,max=220) => row(n,i=>dot(300*rnd(i),rnd(i+20)*max,rnd(i+53)*1.5+.25,'#fff9d6',.4+rnd(i+92)*.6));
  const mountains = (y,c,h=40,seed=0) => path('M-20 415V'+y+row(18,i=>'L'+(i*20-8)+' '+(y-Math.round(h*(.3*rnd(i+seed)+.36*(1+Math.sin((i+seed)*.7))))))+'V410Z',c);
  const pine = (x,y,s,c) => group(x,y,s,path('M0-80L-9-52L-4-55L-14-36L-7-38L-19-17L-7-21L-16-10L-2-11L-2 0H2V-11L16-9L10-18L20-16L8-35L14-32L4-56L9-52Z',c));
  const grove = (y,h,c,seed=0) => row(23,i=>pine(i*15-12,y+8*rnd(i+seed),h*(.45+.85*rnd(i+seed)),c))+rect(0,y-3,300,411-y,c);
  const signal = (x,y,s) => group(x,y,s,rect(-2,-124,5,124,'#1b3f51')+rect(-7,-104,16,6,'#203b4d')+rect(-8,-126,19,42,'#163342',6)+dot(1.5,-116,6.5,'#0b2436')+dot(1.5,-116,4.3,'#fd6342')+dot(.6,-116,2.6,'#ffb962')+dot(1.5,-104,5.8,'#0b2436')+dot(1.5,-92,5.8,'#0b2436')+line('M-4-74H5m-9 6h9m-9 6h9m-9 6h9m-9 6h9','#f4bf50',2));
  const train = () => {
    const windows = row(5,i=>group(i*38,0,1,rect(0,0,35,30,'#183845',2)+rect(2,2,31,25,'#588a99')+path('M3 4H32V8L8 25H3Z','#9cc3c4',.6)+line('M17 0V29M0 10H35','#294451',1.3)+rect(7,36,18,1,'#e1b76f')));
    return '<g transform="translate(-42 244) skewY(-5)">'+rect(-8,-7,267,11,'#233f46',5)+rect(29,-15,58,13,'#59727c',2)+rect(133,-14,55,9,'#455d66')+rect(0,-4,279,83,'#ffe4a8',9)+rect(0,45,225,30,'#1c786d')+rect(0,42,230,2,'#e36345')+rect(0,68,249,12,'#203940')+rect(0,72,255,11,'#172e38')+group(5,9,1,windows)+rect(195,8,30,60,'#143846',2)+rect(197,10,26,56,'#f9e3ad')+rect(197,45,26,21,'#2e877a')+rect(199,14,22,27,'#4f777e')+rect(209,9,2,57,'#284953')+
      '<g transform="translate(222 -5) skewY(7)">'+rect(0,0,73,81,'#ffecb7',10)+rect(4,7,65,40,'#183b43',5)+rect(7,12,24,31,'#427085',2)+rect(42,12,24,31,'#385969',2)+path('M7 32V12H29Z M43 23V12H63L43 36Z','#a8d0d1',.62)+rect(24,4,22,7,'#162e39',1)+rect(29,6,12,3,'#eeb563')+rect(0,50,73,25,'#287361',3)+rect(0,54,73,3,'#ee7547')+dot(10,61,6,'#1f3b3f')+dot(10,61,4,'#fff191')+dot(63,61,6,'#153b40')+dot(63,61,4,'#fff191')+rect(3,73,67,9,'#193340')+rect(12,80,48,6,'#102535')+rect(23,66,27,3,'#e4dab0')+'</g></g>';
  };
  const station = () => sky('#0a70b2','#8fdded','#f7ecbb')+clouds(207,143,1.43)+clouds(-18,162,.89)+clouds(89,155,.48)+clouds(65,195,1.4,'#fff5da',.72)+birds(184,92,.9)+
    mountains(231,'#5e9aab',36,6)+rect(0,224,300,145,'#2387a3')+rect(0,245,300,96,'#1e9eae')+
    row(65,i=>rect(300*rnd(i),225+54*rnd(i+24),rnd(i+18)*22+1,.6+rnd(i+3)*1.7,i%3?'#8ddad3':'#fafccc'))+
    path('M0 314L300 270V400H0Z','#1c4655')+line('M0 329L300 280M0 336L300 284','#cb8c5d',3)+
    rect(268,109,4,173,'#244557')+line('M240 124H301M245 151H290M246 124l23 23 23-23M262 110v172','#344d5b',2)+
    line('M-10 130Q82 182 248 122Q274 116 319 77M-10 139Q130 179 295 123M-10 176Q148 201 311 136M-10 174Q148 199 311 134','#253f54',1.2)+
    train()+signal(41,330,.96)+signal(285,289,.6)+
    row(116,i=>{const x=rnd(i)*330-10;const y=350+(.75-rnd(i+15))*44-(x>228?42:0);return group(x,y,1,path('M0 31Q-3-6 15-38Q7-13 9 35Z',i%2?'#174948':'#308569'),35*rnd(i+4)-31)+dot(x,y+3,rnd(i+9)*4+1,['#f8cd56','#ffe7a4','#f6924f','#ffd862'][i%4]);})+
    path('M0 395Q66 355 160 375T300 353V400H0Z','#123a3c');
  const starChart = () => sky('#10153d','#424082','#ebb3b2',54)+stars(126,254)+
    dot(206,130,46,'#fff6d2')+dot(191,113,45,'#303271')+flare(148,162,1.15)+flare(40,148,.68)+flare(250,54,.49)+
    line('M186 5L74 147M175 30L74 147','#f4e6ca',1.2,.75)+line('M0 242Q113 164 300 196M0 257Q113 181 300 202M0 272Q113 202 300 210','#bfb3f0',.7,.7)+
    line('M10 198L48 179L72 213L107 166L113 123L134 118','#d2cff3',1)+[[10,198],[48,179],[72,213],[107,166],[113,123],[134,118]].map(pt=>dot(...pt,2.2,'#fff4be')).join('')+
    mountains(318,'#6565ab',62,2)+mountains(336,'#3f3f74',67,0)+mountains(368,'#232744',53,9)+
    row(52,i=>dot(290*rnd(i),334+32*rnd(i+33),2*rnd(i+65),'#ffda9c'))+path('M0 341Q117 310 300 388V400H0Z','#121531')+
    group(99,319,1.2,dot(0,-34,15,'#151632')+rect(-20,-34,40,35,'#151632')+rect(-26,-32,52,6,'#151632')+group(-5,-39,1,rect(0,-4,33,7,'#151632'),-32))+line('M30 319H173M120 304v30m12-30v27M116 305h39v38','#171833',2.3);
  const forest = () => sky('#29776a','#99ce94','#f3e3a1',43)+dot(150,202,104,'#ffe99b')+dot(149,202,94,'#fff0ae')+
    mountains(301,'#80baa0',92,3)+grove(310,1.17,'#368674')+grove(345,1.45,'#206453',3)+path('M141 267Q112 280 146 297T117 400H263Q187 326 178 318T151 266Z','#f2d690')+
    row(7,i=>pine([6,49,79,282,279,244,18][i],356-13*rnd(i),[4.3,2.8,1.7,4.7,3.5,2.7,3.4][i],'#08433e'))+
    line('M0 0Q58 245 4 400M282 400Q253 269 291 0','#103737',20)+
    line('M13 223Q120 102 128-20M280 155Q184 117 202-10','#133d38',9)+
    row(36,i=>dot(300*rnd(i),100*rnd(i+5)-18,rnd(i+25)*44,'#124941'))+birds(109,173,.61)+
    group(146,316,.87,dot(0,-37,6,'#173d3c')+path('M-6-31L7-32L17-7L-1-5L-22-12Z','#cc412c')+line('M-3-7l-2 9M4-7l1 10','#233934',3))+row(31,i=>dot(300*rnd(i),131+rnd(i+20)*222,rnd(i+90)*2.3+.6,'#ffd983'));
  const summit = () => sky('#e8795b','#ffbf8c','#ffe6be',57)+dot(158,156,75,'#fff0b7')+clouds(-33,167,.6,'#fff6df',.9)+clouds(196,151,.56,'#fff6df',.85)+
    path('M-8 239L39 197L57 207L112 161L119 167L173 109L187 123L201 147L218 152L250 202L273 180L324 242V400H0Z','#71465a')+
    path('M26 237L112 161L119 167L173 109L143 168L125 185L115 183L70 220L73 208ZM205 191L215 178L247 208L211 155L186 130Z','#ee754f')+
    path('M173 109L124 162L145 151L154 150L142 177L171 137L168 148L180 138L192 154L188 133ZM58 216L112 161L119 167L108 170L94 194L91 186Z','#fff3d2')+
    birds(16,122,.86,'#624256')+mountains(287,'#9a5460',78,2)+mountains(304,'#513650',67,12)+mountains(344,'#332941',55,9)+
    path('M71 282Q138 276 197 301T115 334T210 404H280Q145 348 208 331T205 300T71 282Z','#d98261')+
    pine(4,342,2.1,'#1e2436')+pine(46,343,1.4,'#1e2436')+pine(290,352,1.9,'#1e2436')+grove(380,.86,'#1c2034',5);
  const cat = () => sky('#ffc2a4','#fb8966','#ee664c',95)+dot(150,234,145,'#ffd26e')+
    path('M-10 197L20 101Q24 94 31 104L94 179Q139 161 201 180L258 117Q273 103 275 124L307 239Q310 346 267 359L286 400H8L29 354Q-3 333-10 197Z','#1e2633')+
    path('M16 193L26 126L72 184ZM221 182L260 139L270 205Z','#d67560')+
    group(82,256,1,dot(0,0,38,'#ffe573')+dot(7,-2,24,'#172336')+dot(16,-13,7,'white'))+
    group(224,259,1,dot(0,0,38,'#ffe573')+dot(7,-2,24,'#172336')+dot(15,-13,7,'white'))+
    path('M138 284Q147 279 162 284L150 293Z','#ff9f8c')+line('M149 292q-6 15-23 9m23-9q12 15 27 9M-4 285L94 304M4 324L94 315M314 285L214 303M310 324L214 314','#f4e0ba',2.6)+
    line('M27 360Q136 398 275 363','#db3d30',17)+dot(143,385,17,'#ffba48')+flare(170,129,1.6)+flare(252,80,.8)+flare(41,210,.63);
  const sea = () => sky('#117eb0','#125582','#0b1c43')+path('M92 0H107L25 339H0V264ZM117 0H169L31 389H11ZM192 0H200L133 321H83Z','#c4fff6',.09)+
    row(63,i=>'<circle cx="'+(300*rnd(i))+'" cy="'+(410*rnd(i+31))+'" r="'+(5*rnd(i+18)+.5)+'" fill="none" stroke="#9ee8ef" stroke-width=".85" opacity=".6"/>')+
    group(164,220,1,path('M-155-17Q-145-68-48-60C23-58 61-5 104-14Q103-61 152-70Q141-49 148-29Q150-3 121 0Q130 17 119 37Q112 51 118 73Q79 55 92 6Q54 23 6 37L-22 78Q-55 95-79 93Q-36 58-47 47Q-157 46-155-17Z','#0f3458')+
    path('M-155-17Q-117-1-43-4Q-23-11 0 0Q-63 20-35 46Q-147 51-155-17Z','#8bc7c1')+
    line('M-145-9Q-124 26-55 26M-136-8Q-122 16-48 16M-109-3Q-90 6-57 6','#3b8196',2)+dot(-88,-14,3,'#fff4ce')+line('M-126-42Q-77-67-21-48M-13-45Q23-28 38-19','#2c6d90',5),-19)+
    row(14,i=>group(48+225*rnd(i),317+42*rnd(i+9),.25+rnd(i+77)*.56,path('M-7 0Q2-8 11 0L17-5V5L11 0Q1 7-7 0','#82cfda')))+flare(202,303,1.15);
  const blossom = (x,y,s,c) => group(x,y,s,row(5,i=>group(0,0,1,path('M0 0Q-12-14-2-21L0-17L3-21Q14-14 0 0Z',c),72*i))+dot(0,0,3,'#e9a752'));
  const spring = () => sky('#f1bdbe','#fff3de','#e3876d')+dot(158,174,87,'#ed816a')+clouds(-12,164,.75,'#fff5dd',.86)+clouds(155,201,.94,'#fff5de',.8)+birds(143,123,.8,'#7e4f65')+
    mountains(312,'#d4989a',56,7)+row(16,i=>{const h=rnd(i+31)*66;return rect(i*22,309-h,19,120,'#a26472')+rect(i*22+3,315-h,11,6,'#ffc8ac')})+
    line('M-17 344Q82 89 296 51M64 206Q88 67 99-5M78 185Q137 160 269 204','#623b50',9)+
    row(65,i=>blossom(i%3===0?rnd(i)*325:rnd(i)*86,rnd(i+7)*211,.27+.68*rnd(i+31),['#fae7de','#fff8f1','#edaeb1'][i%3]))+
    path('M0 347H310V410H0Z','#633e57')+line('M0 317H310M0 340H310M35 316V351M78 316V351M116 316V351M165 316V351M200 316V351M254 316V351','#593349',4)+
    group(186,345,1.13,dot(0,-71,10,'#322940')+path('M-6-66H6L10-43L20-27L-13-27L-5-50Z','#342849')+line('M-4-28L-5 1M5-27L8 1','#342847',5)+path('M-7-63L-27-45L-35-47L-7-61L6-65L9-60Z','#b42450'));
  const alley = () => sky('#111431','#4e3a84','#fb567d')+rect(0,315,300,85,'#292545')+
    row(7,i=>{const x=100+i*16,h=45*rnd(i);return rect(x,245-h,15,75+h,'#573f87')+rect(x+5,255-h,3,9,'#e3abcc')})+
    row(12,i=>{const x=i<6?i*20:282-(i-6)*20;const ht=38+(i%6)*35;return rect(x,ht,24,315-ht,'#171836')+row(6,j=>rect(x+5,ht+6+22*j,12,10,(j+i)%3?'#302754':'#9273cf'))})+
    line('M0 64Q150 260 318 120M-1 104Q150 260 318 106M0 144Q125 303 310 171','#201633',3)+
    rect(38,82,24,137,'#f13c66',3)+rect(218,144,23,113,'#06a3b5',3)+rect(20,243,48,35,'#f58057',3)+rect(75,248,30,11,'#d54580')+
    row(4,i=>rect(43,93+30*i,14,18,'#ffa666',2)+rect(222,149+26*i,14,21,'#344571'))+
    row(72,i=>rect(280*rnd(i),315+84*rnd(i+22),40*rnd(i+44),.5+3*rnd(i+5),i%3?'#675988':i%2?'#ff7b7c':'#4ab2c5'))+
    line('M144 305L142 334M155 305L162 334M148 279V266','#151323',5)+path('M142 276H157L163 310H135Z','#161526')+dot(150,271,9,'#12132c')+path('M110 270Q146 226 186 269H149Z','#ed2452')+
    row(82,i=>line('M'+(320*rnd(i))+' '+(400*rnd(i+45))+'l-4 14','#cac1e3',1,.4));
  const summer = () => sky('#10a5b7','#98e1dd','#fff3b4')+clouds(135,177,1.42)+clouds(6,216,.88)+birds(72,165,.68)+mountains(278,'#638e6e',32)+rect(0,277,300,123,'#5e904d')+
    row(64,i=>dot(300*rnd(i),277+118*rnd(i+97),rnd(i+45)*13,'#f8b635'))+
    [[258,223,.77],[110,253,1.06],[204,366,.64],[-24,367,.48]].map(([x,y,s])=>group(x,y,s,line('M0 40Q-34 145 33 240','#165442',12)+path('M-12 104Q47 60 88 95Q64 124-12 104M-14 137Q-74 89-94 119Q-76 150-14 137','#238655')+row(26,i=>group(0,0,1,path('M0-26Q-35-61 1-116Q26-48 0-26',i%2?'#ffd94f':'#ffaf17'),360*i/26))+dot(0,0,56,'#95412c')+dot(0,0,44,'#5c302b')+row(77,i=>dot(4.92*Math.sqrt(i)*Math.cos(i*2.4),4.92*Math.sqrt(i)*Math.sin(i*2.4),1.8,'#e7862c')))).join('');
  const orbit = () => sky('#152556','#4f4e86','#ec796e')+stars(126,360)+dot(147,172,104,'#ff815d')+
    path('M60 116Q149 72 251 179Q247 269 137 276Q42 269 44 175Z','#e74837')+path('M43 167Q120 78 244 217L220 247Q163 293 113 271Q42 244 43 167Z','#9d3353')+
    group(154,161,.95,'<ellipse cx="0" cy="0" rx="215" ry="33" stroke="#ffc350" stroke-width="9" fill="none"/>'+line('M-100-28Q0-60 100-29','#eb563b',20)+dot(145,23,14,'#ffd08b'),-26)+
    mountains(342,'#352752',65)+mountains(389,'#171431',58,3)+flare(39,91,.62)+flare(222,278,.9)+
    group(162,301,1,rect(-26,-14,49,72,'#ede8bb',13)+dot(0,-24,31,'#fcdcba')+rect(-20,-42,42,28,'#1a2649',11)+path('M-18-33L-8-40H4L-19-24Z','#ce5041')+rect(1,6,13,11,'#924655')+line('M-10 48L-26 77M12 49L6 81M-13 2L-39 21M18 2L29-23','#faecce',16),23);
  const town = () => sky('#3ba4a7','#bde7d5','#efe390')+clouds(-10,150,.82)+clouds(164,132,1.1)+birds(171,146)+mountains(290,'#3f9895',55,4)+
    path('M-10 266Q230 136 310 283V410H0Z','#75aa5a')+path('M0 228Q255 260 316 310V410H0Z','#abca5c')+
    group(208,165,.9,path('M-18-1H18L32 105H-32Z','#fdf1ca')+path('M-24-5L0-25L24-5Z','#d55834')+rect(-5,75,10,29,'#61493e')+rect(-5,39,10,14,'#734036')+row(4,i=>group(0,0,1,path('M0-1V-93H14V-29Z','#fef3d2')+line('M0 0V-95H14V-23','#b55128',2),i*90-35))+dot(0,0,7,'#8e422e'))+
    path('M-3 320Q166 276 209 261Q197 291 105 321L211 400H81Z','#f9d07e')+grove(409,.92,'#136252',3)+row(44,i=>dot(308*rnd(i),332+rnd(i+10)*65,4*rnd(i+6),'#f1d168'));
  const inn = () => sky('#851635','#de532c','#ffac51')+dot(165,185,87,'#fff0b5')+mountains(268,'#aa292b',77,1)+
    row(7,i=>pine(i<4?i*25:183+i*17,303,1.7*rnd(i+89)+.7,'#411e2a'))+
    row(3,i=>group(156,197+i*46,.6+i*.29,rect(-86,0,172,57,'#531925')+row(5,j=>rect(j*33-78,14,23,27,'#ffa343'))+path('M-132 0Q-40-1 0-48Q36-1 132 0L101 15H-101Z','#2d1323')+line('M-116-1Q-45-10 0-49Q45-10 116-1','#f8a145',2)))+
    rect(0,350,300,50,'#2b1426')+row(7,i=>rect(125-6*i,351+i*8,64+12*i,5,'#973325'))+line('M-5 102Q153 295 329 171','#391926',2)+row(9,i=>group(i*42,100+i*(37-i*3.91),.76,dot(0,0,16,'#ff6948')+rect(-9,-18,18,6,'#281732')+rect(-9,15,18,5,'#281732')))+birds(169,128,.64,'#ba422c');
  const scenes = [station,starChart,forest,summit,cat,sea,spring,alley,summer,orbit,town,inn];
  const titles = [
    ['海风和车站','THE SEA BREEZE','#fffdec',49,77],['今天的星图','ATLAS OF STARS','#ffdf97',43,72],
    ['青苔与信使','THE COURIER','#ffefbb',44,77],['向北，去见山','NORTHBOUND','#fff4cf',40,66],
    ['猫的日记','A CAT’S DIARY','#231e30',48,75],['深海电台','RADIO  ·  07.15','#efffd8',52,82],
    ['春日来信','A SPRING LETTER','#862945',46,74],['雨巷零点','MIDNIGHT','#ffeaec',49,73],
    ['盛夏纪行','SUMMER TRIP','#fffdd6',49,83],['轨道之外','BEYOND ORBIT','#ffe6bd',49,68],
    ['风起小镇','BREEZY  HILL','#fff8ce',50,70],['山茶旅社','CAMELLIA INN','#ffe7a7',48,69],
  ];
  const svg = (w,h,content) => '<svg width="'+w+'" height="'+h+'" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+w+' '+h+'">'+content+'</svg>';
  const cover = (id,artOnly=false) => {
    const [title,subtitle,color,size,y]=titles[id];
    const letter=id===4?'6':'2';
    return svg(300,400,scenes[id]()+(artOnly?'':'<text font-family="STSong, SimSun, serif" x="151" y="'+y+'" fill="'+color+'" font-weight="bold" font-size="'+size+'" letter-spacing="'+letter+'" text-anchor="middle" stroke="'+color+'" stroke-width=".85">'+title+'</text>'+
      '<text x="150" y="'+(y+22)+'" font-size="10.5" font-weight="bold" fill="'+color+'" letter-spacing="3" text-anchor="middle" font-family="Arial">'+subtitle+'</text>'));
  };
  const panel=(id,box,view,extra='')=>'<svg x="'+box[0]+'" y="'+box[1]+'" width="'+box[2]+'" height="'+box[3]+'" viewBox="'+view+'" preserveAspectRatio="xMidYMid slice">'+scenes[id]()+extra+'</svg>';
  const bubble=(x,y,str)=>group(x,y,1,rect(0,0,str.length*14+25,36,'#fffef3',1)+'<text x="11" y="23" font-size="14" font-family="Microsoft Yahei,sans-serif" fill="#1a2733">'+str+'</text>');
  const comic=(id,n)=>{
    const shots = [
      [0,0,0,'开往海边的列车，','终于进站了。'],
      [5,0,1,'好像有人在远方，','给我寄来一片星空。'],
      [10,3,6,'夏天结束以前，','再走一趟吧。'],
      [6,7,4,'是谁在敲门？','原来是你。'],
    ][(n+id)%4];
    return svg(390,646,rect(0,0,390,646,'#fffdf7')+
      panel(shots[0],[8,8,374,253],shots[0]?'0 72 300 203':'0 80 300 203')+
      panel(shots[1],[8,267,145,156],shots[1]?'92 100 159 171':'13 171 151 162')+
      '<svg x="159" y="267" width="223" height="156" viewBox="0 0 223 156">'+
        rect(0,0,223,156,'#594539')+rect(6,6,211,144,'#9a6641')+
        group(111,80,1,rect(-99,-58,198,116,'#403025',1)+rect(-98,-62,196,116,'#ffeac3',1)+
          line('M-2-51V44M6 19H85M6 27H85M6 35H85','#d6ac81')+panel(10,[-90,-54,80,99],'0 0 300 388')+
          rect(46,-54,39,43,'#466979')+rect(50,-50,31,35,'#b1dbc7')+path('M50-15L62-43L81-15','#235866')+
          '<circle cx="45" cy="-23" r="22" fill="none" stroke="#ad5f48" stroke-width="2"/>'+line('M12-31H76M10-22H74M12-16H76','#ac6a4e'),-9)+'</svg>'+
      panel(shots[2],[8,429,374,209],shots[2]?'0 128 300 168':'36 190 263 147')+
      bubble(21,21,shots[3])+bubble(363-14*shots[4].length,585,shots[4]));
  };
  const uri = value => 'data:image/svg+xml;charset=UTF-8,'+encodeURIComponent(value);
  // 同一份压力样本同时进入实际 SPA 和原型。封面仍用短书名，长副题只进入作品元数据。
  const extended = [
    '海风和车站｜在夏天结束以前写给远方的十七封信 · 海岸巡游特别篇（上卷）',
    '今天的星图：从没有路灯的那条街一直走到北极星 · 冬季观测日记 Vol. 07（完）',
    '青苔与信使 · 有一天，森林里所有的信箱都消失了',
    '向北，去见山 / AcrossTheMountainsAndBackAgain · Vol. 12',
    '猫的日记｜特别篇：那个下雨的午后与没有寄出的信',
    '深海电台：凌晨四点，从鲸鱼背上传来的一段留言',
  ];
  return {books,extended,initial,episode,cover,comic,uri};
})();
if (typeof module !== 'undefined') module.exports = JMArt;
