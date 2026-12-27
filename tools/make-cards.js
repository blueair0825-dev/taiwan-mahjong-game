/* node tools/make-cards.js：把維基共享資源的標準牌面（CC0）轉成遊戲用的圖
   cards/big-s01.webp 800×1200 咪牌用；cards/s01.webp 240×360 桌上和手牌用（角落數字放大）。s h d c＝♠♥♦♣，01＝A，13＝K */
const fs=require('fs'),path=require('path'),cp=require('child_process'),os=require('os');
const D=path.join(__dirname,'../../_草圖_十一點半牌桌'),OUT=path.join(process.argv[2]||path.join(__dirname,'..'),'cards');fs.mkdirSync(OUT,{recursive:true});
const F=JSON.parse(fs.readFileSync(path.join(D,'faces.json'),'utf8')),N=['ace','2','3','4','5','6','7','8','9','10','jack','queen','king'],SU={s:'spades',h:'hearts',d:'diamonds',c:'clubs'};
const demo=fs.readFileSync(path.join(D,'demo.js'),'utf8'),lib=demo.slice(demo.indexOf('  var W = 200'),demo.indexOf('  function back(x)')).replace("el.toDataURL()","el.toDataURL('image/webp',.86)");
const html=`<meta charset=utf-8><body><script>window.FACES=${JSON.stringify(F)};(function(){var SU=['♠','♥','♦','♣'],LB=['A','2','3','4','5','6','7','8','9','10','J','Q','K'];function red(c){var s=Math.floor(c/13);return s===1||s===2}
${lib}
var need=52;SUITS.forEach(function(s,i){NAMES.forEach(function(r,j){var im=ART[i*13+j]=new Image();im.onload=function(){if(!--need){var o={};for(var c=0;c<52;c++)o[c]=mini(c);var p=document.createElement('pre');p.id='out';p.textContent=JSON.stringify(o);document.body.innerHTML='';document.body.appendChild(p)}};im.src=FACES[r+'-'+s]})})})()</script>`;
const t=fs.mkdtempSync(path.join(os.tmpdir(),'cards-'));fs.writeFileSync(path.join(t,'a.html'),html);
const dom=cp.execFileSync('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--disable-gpu','--mute-audio','--user-data-dir='+path.join(t,'p'),'--virtual-time-budget=20000','--dump-dom','file:///'+path.join(t,'a.html').replace(/\\/g,'/')],{maxBuffer:1e8}).toString();
const o=JSON.parse(/<pre id="out">([\s\S]*?)<\/pre>/.exec(dom)[1]),b=u=>Buffer.from(u.split(',')[1],'base64');let a=0,z=0;
Object.keys(SU).forEach((k,i)=>N.forEach((n,j)=>{const f=k+String(j+1).padStart(2,'0')+'.webp',x=b(o[i*13+j]),y=b(F[n+'-'+SU[k]]);a+=x.length;z+=y.length;fs.writeFileSync(path.join(OUT,f),x);fs.writeFileSync(path.join(OUT,'big-'+f),y)}));
console.log('小圖',Math.round(a/1024)+'KB','大圖',Math.round(z/1024)+'KB');
