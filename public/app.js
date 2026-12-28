const CATS={cakes:"Cake shops and bakers",venues:"Party venues",entertainers:"Entertainers and kids' shows",supplies:"Party supplies and decorations",food:"Party food and catering"};
let L=[],cat="",q="",area="";
const esc=s=>String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
let st;function reveal(){clearTimeout(st);st=setTimeout(()=>{const b=document.querySelector(".bar");if(!b)return;const y=b.getBoundingClientRect().top;if(y>innerHeight*.6)window.scrollTo({top:scrollY+y-90,behavior:"smooth"})},350)}
function tiles(){$("tiles").innerHTML=Object.entries(CATS).map(([k,v])=>`<button class="tile c-${k}" data-cat="${k}" aria-pressed="${cat===k}"><h2>${esc(v)}</h2><span>${L.filter(x=>x.category===k).length} listings</span></button>`).join("")}
const where=x=>x.area==="All of NZ"?"All of NZ":(x.city?x.city+", ":"")+x.area;
function cards(){
  const r=L.filter(x=>(!cat||x.category===cat)&&(!area||x.area===area||x.area==="All of NZ")&&(!q||(x.name+" "+x.description+" "+x.city+" "+x.area).toLowerCase().includes(q)));
  $("count").textContent=r.length+(r.length===1?" listing":" listings");
  $("grid").innerHTML=r.length?r.map(x=>`<article class="card c-${esc(x.category)}"><h3><a href="/listing/${esc(x.slug)}">${esc(x.name)}</a></h3><span class="tag">${esc(CATS[x.category])}</span><span class="tag" style="background:#fff;color:var(--ink)">${esc(where(x))}</span><p>${esc(x.description)}</p>${x.address?`<p class="meta">${esc(x.address)}</p>`:""}${x.phone?`<p class="meta">${esc(x.phone)}</p>`:""}${/^https?:\/\//.test(x.website)?`<p><a href="${esc(x.website)}" rel="noopener nofollow" target="_blank">Visit website</a></p>`:""}</article>`).join(""):`<div class="empty"><h3>${area?"No listings in "+esc(area)+" yet":"No listings match yet"}</h3><p>Know a business that belongs here? <a href="/submit.html">Add it to the directory</a>.</p></div>`;
}
$("tiles").addEventListener("click",e=>{const b=e.target.closest(".tile");if(!b)return;cat=cat===b.dataset.cat?"":b.dataset.cat;tiles();cards();reveal()});
$("q").addEventListener("input",e=>{q=e.target.value.trim().toLowerCase();cards();reveal()});
$("area").addEventListener("change",e=>{area=e.target.value;cards();reveal()});
(async()=>{try{const r=await fetch("/api/listings");if(!r.ok)throw 0;L=await r.json()}catch(e){$("grid").innerHTML='<div class="empty"><h3>Could not load listings</h3><p>Please refresh the page.</p></div>';return}tiles();cards()})();
