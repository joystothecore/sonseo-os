const C={o:"#2E1F33",0:"#1F4D3C",1:"#3C8A52",2:"#6CBF5A",3:"#B7E07A",p:"#E58B6B",q:"#C4644F",r:"#8F4343",h:"#F7B893",s:"#5E382F",t:"#8C5A42",u:"#AD7753",a:"#FFC2D1",b:"#F07A9B",c:"#A83A63",y:"#FFE08A",e:"#FF9A80",f:"#E0483F",g:"#8E2338",w:"#FFFFFF",m:"#F6D9A6",n:"#D9A363",k:"#A5D08B",l:"#8FC07C",v:"#7DAF72",S:"#DDE9F5",F:"#C99A6B",G:"#8A5F48",x:"#C9BFD6"};
const mk=(w,h)=>({w,h,d:Array(w*h).fill("")});
const set=(g,x,y,c)=>{x=Math.round(x);y=Math.round(y);if(x>=0&&y>=0&&x<g.w&&y<g.h)g.d[y*g.w+x]=c};
const lay=(g,o,f)=>{const t=mk(g.w,g.h);f(t);t.d.forEach((c,i)=>{if(!c)return;const x=i%g.w,y=(i-x)/g.w;if(o)[[1,0],[-1,0],[0,1],[0,-1]].forEach(([a,b])=>{const X=x+a,Y=y+b;if(X>=0&&Y>=0&&X<g.w&&Y<g.h&&!t.d[Y*g.w+X])set(g,X,Y,o)})});t.d.forEach((c,i)=>{if(c)g.d[i]=c})};
const st=(g,rows,x,y,o,flip)=>lay(g,o,t=>rows.forEach((r,j)=>[...r].forEach((c,i)=>{if(c!=".")set(t,x+(flip?r.length-1-i:i),y+j,c)})));
const BIG=["...3333..",".3322222.","332222221","322221111",".2111111.","..111...."],MID=["..333.",".32222","322211",".111.."];
const FL=[".aab.","aabab","abybb","babbb",".bbb."],FR=[".ef.","efff","fffg",".fg."];
const blob=(g,cx,cy,r)=>lay(g,"0",t=>{for(let y=-r;y<=r;y++)for(let x=-r;x<=r;x++){if(x*x+y*y>r*r+r*.6)continue;const v=x*.6+y,h=Math.floor(rnd((cx+x>>1)*31+(cy+y>>1)*17)*5);set(t,cx+x,cy+y,v<-r*.55?(h<2?"3":"2"):v<r*.35?(h==0?"1":"2"):(h==0?"2":"1"))}});
const spark=(g,x,y)=>[[0,0],[1,0],[-1,0],[0,1],[0,-1]].forEach(([a,b])=>set(g,x+a,y+b,"w"));
const sprite=(n,full,pot)=>{const g=mk(32,pot?42:32);
if(pot){lay(g,"o",t=>{for(let y=29;y<=39;y++){const k=Math.floor((y-29)/4);for(let x=9+k;x<=22-k;x++)set(t,x,y,x<11+k?"h":x>19-k?"r":x>15?"q":"p")}});lay(g,"o",t=>{for(let y=25;y<=28;y++)for(let x=7;x<=24;x++)set(t,x,y,y==25&&x<20?"h":x>21?"r":x>16?"q":"p")});lay(g,"o",t=>{for(let x=9;x<=22;x++){set(t,x,24,x%4==1?"u":"t");if(x>10&&x<21)set(t,x,23,x%5==2?"u":"t")}})}
else lay(g,"o",t=>{for(let y=23;y<=30;y++){const w=[5,8,10,11,12,13,13,12][y-23];for(let x=-w;x<w;x++){const h=(x*5+y*11+200)%9;set(t,16+x,y,h==0?"u":y>28||h==4?"s":"t")}}});
const stem=(top)=>lay(g,"0",t=>{for(let y=top;y<=23;y++){set(t,15,y,"2");set(t,16,y,"1")}});
const L=(R,y,s=0)=>{st(g,R,17-s,y,"0");st(g,R,15-R[0].length+s,y,"0",1)};
if(full&&n>5)n=Math.max(n,8);
if(n==1)st(g,[".mm.","mmmn","mmnn","mnnn",".nn."],14,19,"o");
if(n==2){stem(17);L(BIG,12,1)}
if(n==3){stem(12);L(BIG,14,1);st(g,[".3.","322","321","221",".1."],14,8,"0")}
if(n==4){stem(9);L(BIG,15,1);L(MID,9,1);st(g,[".3.","322","321","221",".1."],14,4,"0")}
if(n>=5){stem(17);blob(g,9,14,5);blob(g,22,14,5);blob(g,16,15,6);blob(g,15,8,7);
[[13,3],[5,12],[21,12],[13,14],[17,8]].slice(0,Math.min(5,n-5)).forEach(([x,y])=>st(g,FL,x,y,"c"));
[[9,8],[19,4],[9,17]].slice(0,full&&n>5?3:Math.max(0,n-10)).forEach(([x,y])=>st(g,FR,x,y,"g"));}
if(full){spark(g,4,4);spark(g,28,3);spark(g,29,20)}return g};
const TREE=["....3....","...322...","..33221..","..32221..",".3322211.",".3222111.","332222111","322221111",".1221110.","...qr....","...qr...."];
const rnd=i=>{const v=Math.sin(i*127.1+3.7)*43758.5;return v-Math.floor(v)};
const mount=(g,cx,py,base,k,sk,cols,o,snow,tip=3)=>lay(g,o,t=>{for(let y=py;y<base;y++){const D=y-py,h=Math.min(D*1.1+.5,D*k+tip+(D>8?Math.floor(rnd(Math.floor(y/4)+sk)*3):0)),mid=Math.floor(rnd(Math.floor(y/5)+sk*3)*3)+D*.06;for(let x=-Math.floor(h);x<=h;x++){const s=x<mid-h*.35?0:x<mid+h*.2?1:2;const sn=snow&&y-py<snow+Math.floor(rnd(x+sk*9)*4);set(t,cx+x,y,sn?(s==2?"x":"w"):cols[s])}}});
const cloud=(g,x,y)=>st(g,["....www.....","..wwwwwww...",".wwwwwwwwww.","wwwwwwwwwwww"],x,y,"");
const garden=(W=98)=>{const g=mk(W,162);for(let y=0;y<162;y++)for(let x=0;x<W;x++)set(g,x,y,y<22-Math.round(Math.sin(x*.11)*4)?"S":y<27?"l":"k");cloud(g,8,3);cloud(g,W-30,6);for(let x=2;x<W;x+=8)st(g,["FF","FF","FF","FF","FF","FF","FG"],x,20,"G");for(let y of[22,25])for(let x=0;x<W;x++)if(![2,3].includes(x%8))set(g,x,y,"F");for(let i=0;i<70;i++){const x=Math.floor(rnd(i)*(W-2)),y=31+Math.floor(rnd(i+200)*129);set(g,x,y,"v");set(g,x+1,y-1,"v");set(g,x+2,y,"v")}return g};
// has(d): 그날 나무가 있으면 참, len: 그달의 날 수
const hill=(W,len,has)=>{const g=mk(W,215),c0=W>>1;g.d.fill("S");cloud(g,10,30);cloud(g,W-30,18);cloud(g,W-38,62);mount(g,18,120,215,.6,4,["l","l","v"],"",0);mount(g,W-14,110,215,.6,9,["l","l","v"],"",0);mount(g,c0,50,215,.45,1,["3","k","v"],"1",0,7);let d=0;[8,7,5,4,3,3,1].forEach((c,r)=>{const y=205-r*18;for(let i=0;i<c;i++){d++;if(d>len)return;const x=Math.round(c0+(i-(c-1)/2)*(r<2&&W>=128?15:14));if(has(d))st(g,TREE,x-4,y-10,"0");else{set(g,x,y,"t");set(g,x+1,y,"t");set(g,x,y-1,"u");set(g,x+1,y-1,"u")}}});return g};
// grown(0~1): 이번 달 날 수에서 나무를 심은 날의 비율. 점선은 달이 끝났을 때의 크기
const range=(W=130,hasMonth=m=>m<12,curMonth=12,grown=0)=>{const g=mk(W,190),sx=W/12.6,tones=[["k","l","v"],["3","2","1"],["2","1","0"]];g.d.fill("S");cloud(g,14,10);cloud(g,W-46,4);const m=[48,70,58,84,102,76,90,118,96,110,82,60];[0,1,2].forEach(l=>m.forEach((h,i)=>{if(i%3==l&&i+1<curMonth&&hasMonth(i+1))mount(g,Math.round(sx*(i+.8)),165-h,165,.24,i*5+2,tones[l],"0",h>80?10:0,2)}));if(curMonth>=1&&curMonth<=12){const cx=Math.round(sx*(curMonth-.2)),full=m[curMonth-1];if(grown>0){const h=Math.round(10+(full-10)*Math.min(1,grown));mount(g,cx,165-h,165,.24,curMonth*5-3,tones[(curMonth-1)%3],"0",h>80?10:0,2)}for(let y=0;y<full;y++)if(y%4<2){const h=y*.24+2;set(g,cx-h,165-full+y,"o");set(g,cx+h,165-full+y,"o")}}for(let y=165;y<190;y++)for(let x=0;x<W;x++)set(g,x,y,y<167?"2":"1");return g};
// 완료 수(done)와 그날 전체 수(total)를 식물 단계로 바꿈. 손서 규칙(2026-12-23 11:55)
// 단계: 0 흙, 1 씨앗, 2 새싹, 3 줄기, 4 잎, 5 풍성해짐, 6부터 꽃
const FEW={1:[0,5],2:[0,3,5],3:[0,2,4,5],4:[0,2,3,4,5]};
const stageOf=(done,total)=>total<=0?0:FEW[total]?FEW[total][Math.min(done,total)]:done;
// 전부 끝낸 날: 6개 이상이면 sprite(stage,1)로 꽃과 열매, 5개 이하면 풍성해짐에 반짝임만

export { C, sprite, garden, hill, range, stageOf };
