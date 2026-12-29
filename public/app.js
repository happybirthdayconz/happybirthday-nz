const CATS={cakes:"Cake shops and bakers",venues:"Party venues",entertainers:"Entertainers and kids' shows",supplies:"Party supplies and decorations",food:"Party food and catering"};
let L=[],cat="",q="",area="",cu="",shown=12;const STEP=12;
const esc=s=>String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
let st;function reveal(){clearTimeout(st);st=setTimeout(()=>{const b=document.querySelector(".bar");if(!b)return;const y=b.getBoundingClientRect().top;if(y>innerHeight*.6)window.scrollTo({top:scrollY+y-90,behavior:"smooth"})},350)}
const CUISINES=["Indian", "Chinese", "Pacific Island", "Māori (hāngī)", "Italian and pizza", "Mediterranean", "BBQ and spit roast", "Grazing and platters", "Thai", "Japanese", "Burgers and fast food", "Desserts and sweets", "Other"];
function cuisineBox(){const s=$("cuisine");if(!s)return;const on=cat==="food";s.hidden=!on;if(!on){cu="";s.value=""}}
function tiles(){$("tiles").innerHTML=Object.entries(CATS).map(([k,v])=>`<button class="tile c-${k}" data-cat="${k}" aria-pressed="${cat===k}"><h2>${esc(v)}</h2><span>${L.filter(x=>x.category===k).length} listings</span></button>`).join("")}
const where=x=>x.area==="All of NZ"?"All of NZ":(x.city?x.city+", ":"")+x.area;
function cards(){
  const r=L.filter(x=>(!cat||x.category===cat)&&(!area||x.area===area||x.area==="All of NZ")&&(!cu||x.cuisine===cu)&&(!q||(x.name+" "+x.description+" "+x.city+" "+x.area+" "+(x.cuisine||"")).toLowerCase().includes(q)));
  const vis=r.slice(0,shown);$("count").textContent=r.length>vis.length?"Showing "+vis.length+" of "+r.length:r.length+(r.length===1?" listing":" listings");
  $("grid").innerHTML=r.length?vis.map(x=>`<article class="card c-${esc(x.category)}${x.featured?" feat":""}"><h3><a href="/listing/${esc(x.slug)}" data-track="card" data-slug="${esc(x.slug)}">${esc(x.name)}</a></h3>${x.featured?`<span class="tag star">Early supporter</span>`:""}<span class="tag">${esc(CATS[x.category])}</span>${x.cuisine?`<span class="tag">${esc(x.cuisine)}</span>`:""}<span class="tag" style="background:#fff;color:var(--ink)">${esc(where(x))}</span><p>${esc(x.description)}</p>${x.address?`<p class="meta">${esc(x.address)}</p>`:""}${x.phone?`<p class="meta"><a href="tel:${esc(x.phone.replace(/[^0-9+]/g,""))}" data-track="phone" data-slug="${esc(x.slug)}">${esc(x.phone)}</a></p>`:""}${/^https?:\/\//.test(x.website)?`<p><a href="${esc(x.website)}" rel="noopener nofollow" target="_blank" data-track="website" data-slug="${esc(x.slug)}">Visit website</a></p>`:""}</article>`).join(""):`<div class="empty"><h3>${area?"No listings in "+esc(area)+" yet":"No listings match yet"}</h3><p>Know a business that belongs here? <a href="/submit.html">Add it to the directory</a>.</p></div>`;
  let m=$("more");if(!m){m=document.createElement("button");m.id="more";m.type="button";m.className="btn more";m.textContent="Show more listings";m.addEventListener("click",()=>{shown+=STEP;cards()});const w=document.createElement("div");w.className="morewrap";w.appendChild(m);$("grid").after(w)}
  m.parentNode.style.display=r.length>vis.length?"":"none";
}
$("tiles").addEventListener("click",e=>{const b=e.target.closest(".tile");if(!b)return;cat=cat===b.dataset.cat?"":b.dataset.cat;shown=STEP;tiles();cuisineBox();cards();reveal()});
$("q").addEventListener("input",e=>{q=e.target.value.trim().toLowerCase();shown=STEP;cards();reveal()});
$("area").addEventListener("change",e=>{area=e.target.value;shown=STEP;cards();reveal()});
(async()=>{try{const r=await fetch("/api/listings");if(!r.ok)throw 0;L=await r.json()}catch(e){$("grid").innerHTML='<div class="empty"><h3>Could not load listings</h3><p>Please refresh the page.</p></div>';return}tiles();cards()})();

(async()=>{try{const r=await fetch("/api/popular");if(!r.ok)return;const p=await r.json();if(p.length<3)return;$("pop").innerHTML=p.map(x=>`<article class="card c-${esc(x.category)}"><h3><a href="/listing/${esc(x.slug)}" data-track="card" data-slug="${esc(x.slug)}">${esc(x.name)}</a></h3><span class="tag">${esc(CATS[x.category])}</span>${x.featured?`<span class="tag star">Early supporter</span>`:""}<span class="tag" style="background:#fff;color:var(--ink)">${esc(where(x))}</span><p>${esc(x.description)}</p></article>`).join("");$("popwrap").hidden=false}catch(e){}})();

(function(){const s=$("cuisine");if(!s)return;s.innerHTML='<option value="">Any type of food</option>'+CUISINES.map(c=>`<option>${esc(c)}</option>`).join("");s.addEventListener("change",e=>{cu=e.target.value;shown=STEP;cards();reveal()})})();
