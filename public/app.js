const CATS={cakes:"Cake shops and bakers",venues:"Party venues",entertainers:"Entertainers and kids' shows",supplies:"Party supplies and decorations"};
const L=window.LISTINGS||[];let cat="",q="",area="";
const esc=s=>String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
function tiles(){$("tiles").innerHTML=Object.entries(CATS).map(([k,v])=>`<button class="tile c-${k}" data-cat="${k}" aria-pressed="${cat===k}"><h2>${esc(v)}</h2><span>${L.filter(x=>x.category===k).length} listings</span></button>`).join("")}
function cards(){
  const r=L.filter(x=>(!cat||x.category===cat)&&(!area||x.area===area||x.area==="All Auckland")&&(!q||(x.name+" "+x.description).toLowerCase().includes(q)));
  $("count").textContent=r.length+(r.length===1?" listing":" listings");
  $("grid").innerHTML=r.length?r.map(x=>`<article class="card c-${x.category}"><h3>${esc(x.name)}</h3><span class="tag">${esc(CATS[x.category])}</span><span class="tag" style="background:#fff;color:var(--ink)">${esc(x.area)}</span><p>${esc(x.description)}</p>${x.address?`<p class="meta">${esc(x.address)}</p>`:""}${x.phone?`<p class="meta">${esc(x.phone)}</p>`:""}${/^https?:\/\//.test(x.website)?`<p><a href="${esc(x.website)}" rel="noopener nofollow" target="_blank">Visit website</a></p>`:""}</article>`).join(""):`<div class="empty"><h3>No listings match yet</h3><p>Try another category or area, or <a href="submit.html">add a business</a>.</p></div>`;
}
$("tiles").addEventListener("click",e=>{const b=e.target.closest(".tile");if(!b)return;cat=cat===b.dataset.cat?"":b.dataset.cat;tiles();cards()});
$("q").addEventListener("input",e=>{q=e.target.value.trim().toLowerCase();cards()});
$("area").addEventListener("change",e=>{area=e.target.value;cards()});
tiles();cards();
