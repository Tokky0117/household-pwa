export function rasterize(gold,variant){
 const degraded=variant==="degraded";
 if(!["clean","degraded"].includes(variant))throw Error("bad variant");
 const family=degraded?"Noto Serif CJK JP":"Noto Sans CJK JP";
 const angle=degraded?(gold.source.index%2===0?2.5:-2.5)*Math.PI/180:0;
 const w=gold.image.width,h=gold.image.height,pad=degraded?24:0;
 const cos=Math.cos(angle),sin=Math.sin(angle);
 const W=Math.ceil(Math.abs(w*cos)+Math.abs(h*sin))+2*pad,H=Math.ceil(Math.abs(w*sin)+Math.abs(h*cos))+2*pad;
 const tx=W/2-cos*w/2+sin*h/2,ty=H/2-sin*w/2-cos*h/2;
 const canvas=document.createElement("canvas");canvas.width=W;canvas.height=H;
 const ctx=canvas.getContext("2d",{willReadFrequently:true});
 ctx.fillStyle="#eeeee8";ctx.fillRect(0,0,W,H);
 ctx.save();ctx.setTransform(cos,sin,-sin,cos,tx,ty);
 ctx.fillStyle="#fffdf6";ctx.fillRect(0,0,w,h);
 ctx.font='18px "'+family+'"';ctx.textBaseline="alphabetic";ctx.fillStyle=degraded?"#55534e":"#202020";
 for(const t of gold.tokens){
  const [x,y,X]=t.bbox;const actual=ctx.measureText(t.text).width;
  if(!(actual>0))throw Error("empty printed glyph width");
  ctx.save();ctx.translate(x,y+18);ctx.scale((X-x)/actual,1);ctx.fillText(t.text,0,0);ctx.restore();
 }
 ctx.restore();
 if(degraded){
  const tmp=document.createElement("canvas");tmp.width=W;tmp.height=H;tmp.getContext("2d").drawImage(canvas,0,0);
  ctx.filter="blur(0.65px)";ctx.drawImage(tmp,0,0);ctx.filter="none";
  const data=ctx.getImageData(0,0,W,H),pixels=data.data;
  let state=(gold.source.seed^Math.imul(gold.source.family+1,1117)^gold.source.index)>>>0;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const i=(y*W+x)*4;state=(Math.imul(state,1664525)+1013904223)>>>0;
   const shade=1-.21*Math.exp(-Math.pow((x-W*.8)/(W*.24),2));
   const faint=state%113===0&&pixels[i]<180;
   for(let c=0;c<3;c++)pixels[i+c]=Math.round(Math.min(255,(faint?pixels[i+c]*.35+250*.65:pixels[i+c])*shade));
  }
  ctx.putImageData(data,0,0);
 }
 const point=(x,y)=>[cos*x-sin*y+tx,sin*x+cos*y+ty];
 return {png:canvas.toDataURL("image/png").split(",")[1],geometry:{width:W,height:H,variant,font:family,angleDegrees:angle*180/Math.PI,matrix:[cos,sin,-sin,cos,tx,ty],tokens:gold.tokens.map(t=>{const [x,y,X,Y]=t.bbox;return {id:t.id,poly:[point(x,y),point(X,y),point(X,Y),point(x,Y)]};})}};
}
