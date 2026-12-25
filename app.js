const firebaseConfig = {
    apiKey: "AIzaSyBGPtZG34gQYuRHS-L6XQVD2hJzQk82Wtk",
    authDomain: "wbl-22ec7.firebaseapp.com",
    databaseURL: "https://wbl-22ec7-default-rtdb.firebaseio.com",
    projectId: "wbl-22ec7",
    storageBucket: "wbl-22ec7.firebasestorage.app",
    messagingSenderId: "274287684930",
    appId: "1:274287684930:web:f22ec7d9c56341dcc56cdb",
    measurementId: "G-WWMCVQ6Z09"
};
firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();
const auth = firebase.auth();
const FV = firebase.firestore.FieldValue;

const GENRES = ['فانتازيا','أكشن','مغامرات','غموض','رعب','تاريخي','دراما','رومانسي','خيال علمي','كوميدي','نفسي','فلسفي','تطوير الذات','ديني','أطفال'];
const MAX_CHAPTER = 300000;   // حروف
const MAX_COVER = 60000;      // طول صورة الغلاف بعد الضغط
const PAGE_SIZE = 12;

let currentUser = null, isAdmin = false, isStaff = false;
let allBooks = [], lastDoc = null, hasMore = true;
let userFavorites = [], userFollowings = [];
let renderId = 0;
const viewed = new Set();

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const go = path => { if (location.hash === '#' + path) route(); else location.hash = path; };
const canEdit = book => currentUser && book.authorId === currentUser.uid;
const STATUS = { draft: 'مسودة', pending: 'قيد المراجعة', approved: 'مقبول', rejected: 'مرفوض', hidden: 'مخفي' };
const badge = s => `<span class="status ${esc(s || 'draft')}">${STATUS[s] || STATUS.draft}</span>`;
const LICENSES = { all: 'جميع الحقوق محفوظة للمؤلف', share: 'يسمح بمشاركة الرابط والاقتباس القصير مع ذكر المؤلف' };
const rating = b => b.ratingCount ? b.ratingSum / b.ratingCount : (b.rating || 0);
const millis = b => b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
const bookRef = id => db.collection('books').doc(id);
const toBook = d => ({ id: d.id, ...d.data() });

function showToast(msg) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3000);
}
const showLoader = show => { $('loadingSpinner').style.display = show ? 'flex' : 'none'; };
function fail(e, msg = 'تعذر تنفيذ العملية، حاول مرة أخرى') {
    console.error(e);
    const text = !navigator.onLine ? 'لا يوجد اتصال بالإنترنت' : msg;
    showToast(isStaff && e?.code ? `${text} (${e.code})` : text);
}
window.addEventListener('offline', () => showToast('انقطع الاتصال بالإنترنت'));
window.addEventListener('online', () => showToast('عاد الاتصال'));

// المسودات تحفظ في المتصفح حتى لا يضيع النص
const draft = {
    get(k) { try { return JSON.parse(localStorage.getItem('wbl:' + k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem('wbl:' + k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem('wbl:' + k); } catch {} }
};

// تصغير الغلاف داخل المتصفح (بدون Firebase Storage)
async function compressCover(file, ratio = 1.5) {
    const url = URL.createObjectURL(file);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        for (const [w, q] of [[300, .75], [260, .65], [220, .55], [180, .5]]) {
            const h = w * ratio;
            canvas.width = w; canvas.height = h;
            const scale = Math.max(w / img.width, h / img.height);
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, (w - img.width * scale) / 2, (h - img.height * scale) / 2, img.width * scale, img.height * scale);
            const data = canvas.toDataURL('image/jpeg', q);
            if (data.length <= MAX_COVER) return data;
        }
        throw new Error('cover too large');
    } finally { URL.revokeObjectURL(url); }
}

function coverHtml(book, cls = 'card-cover', extra = '') {
    const url = String(book.coverUrl || '');
    const ok = /^(data:image\/(jpeg|webp);base64,|https:\/\/)/.test(url);
    if (ok) return `<div class="${cls}"><img src="${esc(url)}" alt="" loading="lazy">${extra}</div>`;
    const hue = [...String(book.title)].reduce((s, c) => s + c.charCodeAt(0), 0) % 360;
    return `<div class="${cls} gen-cover" style="background:hsl(${hue},45%,35%)"><span>${esc(book.title)}</span>${extra}</div>`;
}

const num = n => Number(n || 0).toLocaleString('en');
const stars = r => `<span class="avg" style="--p:${Math.min(100, Math.max(0, r * 20))}%" aria-label="${r.toFixed(1)} من 5">★★★★★</span>`;
function card(book) {
    const heart = currentUser ? `<button class="heart ${userFavorites.includes(book.id) ? 'on' : ''}" data-action="fav" data-id="${esc(book.id)}" aria-label="المفضلة"><i class="fas fa-heart"></i></button>` : '';
    return `<article class="book-card" data-link="/book/${esc(book.id)}">${coverHtml(book, 'cover', heart)}
        <h4>${esc(book.title)}</h4><p class="by">${esc(book.authorName)}</p>
        <p class="meta"><span><i class="fas fa-star on"></i> ${rating(book).toFixed(1)}</span><span><i class="fas fa-eye"></i> ${num(book.views)}</span><span><i class="fas fa-list"></i> ${num(book.chaptersCount)}</span></p></article>`;
}
function empty(icon, title, text, link, label) {
    return `<div class="empty"><i class="fas ${icon}"></i><h3>${title}</h3><p>${text}</p>${link ? `<button class="btn" data-link="${link}">${label}</button>` : ''}</div>`;
}
const grid = (books, none = empty('fa-book', 'لا توجد كتب هنا بعد', 'كن أول من يملأ هذا الرف.', '/create-book', 'انشر كتابك')) =>
    books.length ? `<div class="grid">${books.map(card).join('')}</div>` : none;
const section = (title, body, link) => `<section><div class="section-head"><h2>${title}</h2>${link ? `<a data-link="${link}">عرض الكل <i class="fas fa-arrow-left"></i></a>` : ''}</div>${body}</section>`;
const shelf = books => `<div class="shelf">${books.map(card).join('')}</div>`;
const GENRE_ICONS = ['fa-dragon','fa-bolt','fa-mountain','fa-magnifying-glass','fa-ghost','fa-landmark','fa-masks-theater','fa-heart','fa-rocket','fa-face-laugh','fa-brain','fa-scale-balanced','fa-seedling','fa-moon','fa-child'];

async function loadBooks(reset) {
    if (reset) { lastDoc = null; hasMore = true; }
    let q = db.collection('books').where('status', '==', 'approved').orderBy('createdAt', 'desc').limit(PAGE_SIZE);
    if (lastDoc) q = q.startAfter(lastDoc);
    const snap = await q.get();
    const books = snap.docs.map(toBook);
    allBooks = reset ? books : [...allBooks, ...books];
    if (snap.docs.length) lastDoc = snap.docs[snap.docs.length - 1];
    hasMore = snap.docs.length === PAGE_SIZE;
}
async function getBook(id) {
    try {
        const snap = await bookRef(id).get();
        return snap.exists ? toBook(snap) : null;
    } catch (e) { if (e.code === 'permission-denied') return null; throw e; }
}
async function booksByAuthor(uid) {
    let q = db.collection('books').where('authorId', '==', uid);
    if (currentUser?.uid !== uid) q = q.where('status', '==', 'approved');
    const snap = await q.get();
    return snap.docs.map(toBook).sort((a, b) => millis(b) - millis(a));
}
async function getChapters(book, all = false) {
    let q = bookRef(book.id).collection('chapters');
    if (!all) q = q.where('status', '==', 'approved');
    const snap = await q.get();
    return snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.number - b.number);
}
// أثر نشاط العضو حتى يمكن حذفه عند حذف الحساب
const track = bookId => db.collection('users').doc(currentUser.uid).collection('activity').doc(bookId).set({ at: FV.serverTimestamp() }, { merge: true });
const moreBtn = () => hasMore ? '<div style="text-align:center;margin-top:1.5rem"><button class="btn ghost" data-action="more">تحميل المزيد</button></div>' : '';

// ---------- الصفحات ----------
async function renderHome(el) {
    if (!allBooks.length) await loadBooks(true);
    const featured = [...allBooks].sort((a, b) => (b.views || 0) - (a.views || 0))[0];
    const last = draft.get('last');
    let html = featured ? `<div class="hero" data-link="/book/${esc(featured.id)}">${coverHtml(featured, 'cover')}<div>
            <span class="tag">الأكثر قراءة</span><h1>${esc(featured.title)}</h1><p class="by">${esc(featured.authorName)}</p>
            <p class="clamp">${esc(featured.description)}</p><span class="btn">اقرأ الآن</span></div></div>`
        : `<div class="hero"><div><h1>حكايتك تبدأ من هنا</h1><p>منصة لنشر وقراءة الروايات والكتب العربية.</p><button class="btn" data-link="/create-book">انشر أول كتاب</button></div></div>`;
    if (last) html += `<div class="continue" data-link="/read/${esc(last.book)}/${esc(last.chapter)}"><i class="fas fa-book-open"></i><div><small>تابع القراءة</small><strong>${esc(last.title)}</strong><small>${esc(last.chapterTitle)}</small></div><i class="fas fa-arrow-left"></i></div>`;
    html += section('تصفح حسب التصنيف', `<div class="genres">${GENRES.map((g, i) => `<button data-link="/explore/${encodeURIComponent(g)}"><i class="fas ${GENRE_ICONS[i]}"></i>${g}</button>`).join('')}</div>`);
    html += section('🆕 أحدث الإصدارات', allBooks.length ? shelf(allBooks.slice(0, 12)) : grid([]), '/explore');
    if (allBooks.length >= 4) {
        html += section('🔥 الأكثر مشاهدة', shelf([...allBooks].sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, 10)));
        html += section('⭐ الأعلى تقييماً', shelf([...allBooks].sort((a, b) => rating(b) - rating(a)).slice(0, 10)));
    }
    const writers = [...new Map(allBooks.map(b => [b.authorId, b.authorName]))];
    if (writers.length) html += section('✍️ كتّابنا', `<div class="writers">${writers.map(([id, name]) => `<button data-link="/author/${esc(id)}"><span class="avatar">${esc([...String(name)][0])}</span>${esc(name)}</button>`).join('')}</div>`);
    html += `<div class="cta"><h2>عندك قصة؟</h2><p>اكتب أو الصق نصك، وأضف فصلاً فصلاً. لا تحتاج PDF ولا برامج.</p><button class="btn light" data-link="/create-book">ابدأ الكتابة</button></div>`;
    el.innerHTML = html;
}

async function renderExplore(el, start) {
    if (!allBooks.length) await loadBooks(true);
    let genre = start ? decodeURIComponent(start) : 'الكل', sort = 'new';
    el.innerHTML = `<h1>استكشف المكتبة</h1><input id="search" placeholder="🔍 ابحث بالعنوان أو الكاتب...">
        <div class="chips scroll">${['الكل', ...GENRES].map(g => `<button class="chip ${g === genre ? 'active' : ''}" data-genre="${g}">${g}</button>`).join('')}</div>
        <select id="sort"><option value="new">الأحدث</option><option value="views">الأكثر مشاهدة</option><option value="rating">الأعلى تقييماً</option></select>
        <div id="results"></div>${moreBtn()}`;
    const draw = () => {
        const q = $('search').value.trim().toLowerCase();
        const list = allBooks.filter(b => (genre === 'الكل' || b.genres?.includes(genre)) && (!q || `${b.title} ${b.authorName}`.toLowerCase().includes(q)));
        if (sort === 'views') list.sort((a, b) => (b.views || 0) - (a.views || 0));
        if (sort === 'rating') list.sort((a, b) => rating(b) - rating(a));
        $('results').innerHTML = grid(list);
    };
    $('search').oninput = draw;
    $('sort').onchange = () => { sort = $('sort').value; draw(); };
    el.querySelectorAll('[data-genre]').forEach(btn => btn.onclick = () => {
        genre = btn.dataset.genre;
        el.querySelectorAll('[data-genre]').forEach(b => b.classList.toggle('active', b === btn));
        draw();
    });
    draw();
}

async function renderLibrary(el) {
    if (!currentUser) return needLogin(el);
    const books = (await Promise.all(userFavorites.map(id => allBooks.find(b => b.id === id) || getBook(id)))).filter(Boolean);
    el.innerHTML = `<h1>مكتبتي</h1><p class="muted">${books.length} كتاب محفوظ</p>${grid(books, empty('fa-bookmark', 'مكتبتك فارغة', 'اضغط على القلب في أي كتاب لتحفظه هنا.', '/explore', 'تصفح الكتب'))}`;
}

function needLogin(el) {
    el.innerHTML = '<div class="empty"><i class="fas fa-feather-alt"></i><h3>سجّل دخولك أولاً</h3><p>تحتاج حساباً لتنشر وتحفظ الكتب.</p><a class="btn" href="login.html">دخول / حساب جديد</a></div>';
}

const words = t => String(t || '').trim().split(/\s+/).filter(Boolean).length;
const dateOf = t => t?.toDate ? t.toDate().toLocaleDateString('ar-u-nu-latn') : '';

async function loadComments(book) {
    const box = $('comments');
    try {
        const snap = await bookRef(book.id).collection('comments').orderBy('createdAt', 'desc').limit(30).get();
        if (!box.isConnected) return;
        box.innerHTML = snap.docs.map(d => {
            const c = d.data();
            const del = currentUser && (c.uid === currentUser.uid || canEdit(book)) ? `<button class="link" data-action="delete-comment" data-id="${esc(book.id)}" data-comment="${esc(d.id)}">حذف</button>` : '';
            return `<div class="comment"><span class="avatar">${esc([...String(c.name)][0])}</span><div><strong>${esc(c.name)}</strong> <small>${dateOf(c.createdAt)}</small><p class="pre">${esc(c.text)}</p>${del}</div></div>`;
        }).join('') || '<p class="muted">لا توجد تعليقات بعد. كن أول من يشارك رأيه.</p>';
    } catch (e) { console.error(e); box.innerHTML = '<p class="muted">تعذر تحميل التعليقات، حاول لاحقاً.</p>'; }
}

async function renderBook(el, id) {
    const book = await getBook(id);
    if (!book) return go('/');
    if (book.status === 'approved' && !viewed.has(id)) { viewed.add(id); bookRef(id).update({ views: FV.increment(1) }).catch(console.error); }
    if (!allBooks.length) await loadBooks(true);
    const all = canEdit(book) || isStaff;
    const chapters = book.bookType === 'pdf' ? [] : await getChapters(book, all);
    const live = book.status === 'approved';
    let mine = 0;
    if (currentUser) {
        try {
            const r = await db.collection('bookRatings').doc(`${currentUser.uid}_${id}`).get();
            if (r.exists) mine = r.data().value;
        } catch (e) { console.error(e); }
    }
    const total = chapters.reduce((s, c) => s + words(c.content), 0);
    const byAuthor = allBooks.filter(b => b.authorId === book.authorId && b.id !== id);
    const similar = allBooks.filter(b => b.id !== id && b.authorId !== book.authorId && b.genres?.some(g => book.genres?.includes(g)));
    const stat = (v, l) => `<div><strong>${v}</strong><small>${l}</small></div>`;
    const blocked = ['rejected', 'hidden'].includes(book.status);
    const notice = canEdit(book) && !live ? `<div class="box">${badge(book.status)}
        <p>${book.status === 'pending' ? 'كتابك قيد مراجعة المشرف، وسيظهر بعد موافقته.' : blocked ? 'كتابك غير ظاهر للعامة. عدّله ثم أعد إرساله.' : 'أضف أول فصل وسيُنشر كتابك مباشرة.'}</p>
        ${blocked && book.reason ? `<p><b>السبب:</b> ${esc(book.reason)}</p>` : ''}
        ${blocked ? `<button class="btn" data-action="submit" data-id="${esc(id)}">إعادة الإرسال</button> <button class="btn ghost" data-action="appeal" data-id="${esc(id)}">اعتراض على القرار</button>` : ''}</div>` : '';
    el.innerHTML = `${notice}<div class="book-hero">${coverHtml(book, 'cover')}
            <h1>${esc(book.title)}</h1>
            <p><a data-link="/author/${esc(book.authorId)}">✍️ ${esc(book.authorName)}</a></p>
            <div class="stars">${stars(rating(book))} <small id="avgText">${rating(book).toFixed(1)} (${num(book.ratingCount)} تقييم)</small></div>
            <div class="chips center">${(book.genres || []).map(g => `<button class="chip" data-link="/explore/${encodeURIComponent(g)}">${esc(g)}</button>`).join('')}</div></div>
        <div class="stats">${stat(num(book.views), 'مشاهدة')}${stat(num(chapters.length), 'فصل')}${stat(num(total), 'كلمة')}${stat(num(Math.ceil(total / 200)), 'دقيقة قراءة')}</div>
        <div class="buttons"><button class="btn grow" data-link="/read/${esc(id)}"><i class="fas fa-book-open"></i> ابدأ القراءة</button>
            ${currentUser ? `<button class="btn ghost" data-action="fav" data-id="${esc(id)}"><i class="fas fa-bookmark"></i> ${userFavorites.includes(id) ? 'محفوظ' : 'حفظ'}</button>` : ''}
            <button class="btn ghost" data-action="share" data-title="${esc(book.title)}"><i class="fas fa-share-alt"></i> مشاركة</button></div>
        ${canEdit(book) ? `<div class="box owner"><strong>أدوات الكاتب</strong><div class="buttons"><button class="btn ghost" data-link="/chapter/${esc(id)}">➕ فصل جديد</button><button class="btn ghost" data-link="/chapters/${esc(id)}">📑 الفصول</button><button class="btn ghost" data-link="/edit-book/${esc(id)}">✏️ تعديل</button><button class="btn danger" data-action="delete-book" data-id="${esc(id)}">🗑️ حذف</button></div></div>` : ''}
        <div class="box"><h3>عن الكتاب</h3><p class="pre">${esc(book.description)}</p><p><i class="fas fa-copyright"></i> ${LICENSES[book.license] || LICENSES.all}</p>${dateOf(book.createdAt) ? `<small class="muted">نُشر في ${dateOf(book.createdAt)}</small>` : ''}</div>
        <div class="box"><h3>الفصول (${chapters.length})</h3>${chapters.map(c => `<div class="row-item" data-link="/read/${esc(id)}/${esc(c.id)}"><b>${Number(c.number)}</b><div><strong>${esc(c.title)} ${all && c.status !== 'approved' ? badge(c.status || 'pending') : ''}</strong><small>${num(words(c.content))} كلمة</small></div><i class="fas fa-chevron-left"></i></div>`).join('') || '<p class="muted">لم يُنشر أي فصل بعد.</p>'}</div>
        ${live ? `${currentUser && !canEdit(book) ? `<button class="link" data-action="report" data-id="${esc(id)}"><i class="fas fa-flag"></i> الإبلاغ عن مخالفة</button>` : ''}<div class="box"><h3>قيّم الكتاب</h3><div class="stars big">${[1,2,3,4,5].map(i => `<i class="fas fa-star rate ${i <= mine ? 'on' : ''}" data-action="rate" data-id="${esc(id)}" data-value="${i}"></i>`).join('')}</div><p class="muted" id="myRating" style="text-align:center">${mine ? `تقييمك: ${mine} من 5` : 'اضغط على نجمة لتقييم الكتاب'}</p></div>
        <div class="box"><h3>التعليقات</h3>${currentUser ? '<textarea id="commentText" rows="3" maxlength="1000" placeholder="ما رأيك في الكتاب؟"></textarea><button class="btn" id="sendComment">نشر التعليق</button>' : '<p><a href="login.html">سجّل دخولك</a> لتعلّق.</p>'}<div id="comments"><p class="muted">جارٍ التحميل...</p></div></div>` : ''}
        ${byAuthor.length ? section('المزيد من الكاتب', shelf(byAuthor)) : ''}${similar.length ? section('قد يعجبك أيضاً', shelf(similar.slice(0, 10))) : ''}`;
    if (live && currentUser) $('sendComment').onclick = async () => {
        const btn = $('sendComment'), box = $('commentText'), text = box.value.trim();
        if (!text) return showToast('اكتب تعليقك أولاً');
        if (!navigator.onLine) return showToast('لا يوجد اتصال، تعليقك باقٍ في الصندوق');
        btn.disabled = true; btn.textContent = 'جارٍ الإرسال...';
        const slow = setTimeout(() => { btn.textContent = 'الاتصال بطيء، انتظر...'; }, 6000);
        try {
            await track(id);
            await bookRef(id).collection('comments').add({ uid: currentUser.uid, name: currentUser.username, text, createdAt: FV.serverTimestamp() });
            box.value = '';
            showToast('✓ نُشر تعليقك');
            await loadComments(book);
        } catch (e) { fail(e, e.code === 'permission-denied' ? 'لم يُنشر التعليق: قد يحتوي كلمة غير مسموحة' : 'لم يُرسل التعليق'); }
        clearTimeout(slow);
        btn.disabled = false; btn.textContent = 'نشر التعليق';
    };
    if (live) loadComments(book);
}

async function renderReader(el, id, chapterId) {
    const book = await getBook(id);
    if (!book) return go('/');
    const back = `<button class="btn ghost" data-link="/book/${esc(id)}"><i class="fas fa-arrow-right"></i> الكتاب</button>`;
    if (book.bookType === 'pdf') {
        const url = /^https:\/\//.test(book.pdfUrl || '') ? book.pdfUrl : '';
        el.innerHTML = `${back}<iframe src="${esc(url)}" width="100%" style="height:80vh"></iframe>`;
        return;
    }
    const chapters = await getChapters(book, canEdit(book) || isStaff);
    if (!chapters.length) { showToast('لا توجد فصول'); return go('/book/' + id); }
    const i = chapterId ? chapters.findIndex(c => c.id === chapterId) : 0;
    if (i < 0) return go('/book/' + id);
    const c = chapters[i], prev = chapters[i - 1], next = chapters[i + 1];
    draft.set('last', { book: id, chapter: c.id, title: book.title, chapterTitle: c.title });
    const prefs = draft.get('reader') || { size: 20, theme: '' };
    el.innerHTML = `<div class="reader-bar">${back}<span><button class="btn ghost" id="smaller">أ−</button><button class="btn ghost" id="bigger">أ+</button><button class="btn ghost" id="paper" aria-label="لون الصفحة"><i class="fas fa-palette"></i></button></span></div>
        <select id="jump">${chapters.map(x => `<option value="${esc(x.id)}" ${x.id === c.id ? 'selected' : ''}>${Number(x.number)}. ${esc(x.title)}</option>`).join('')}</select>
        <article id="page" oncopy="return false" oncut="return false" oncontextmenu="return false" ondragstart="return false"><small>${esc(book.title)} · الفصل ${i + 1} من ${chapters.length}</small><h1>${esc(c.title)}</h1><div class="pre">${esc(c.content)}</div><p><small>© ${esc(book.authorName)} — ${LICENSES[book.license] || LICENSES.all}</small></p></article>
        ${currentUser && !canEdit(book) ? `<button class="link" data-action="report" data-id="${esc(id)}" data-chapter="${esc(c.id)}"><i class="fas fa-flag"></i> الإبلاغ عن هذا الفصل</button>` : ''}
        <div class="buttons">${prev ? `<button class="btn ghost grow" data-link="/read/${esc(id)}/${esc(prev.id)}">السابق</button>` : ''}${next ? `<button class="btn grow" data-link="/read/${esc(id)}/${esc(next.id)}">الفصل التالي</button>` : `<button class="btn grow" data-link="/book/${esc(id)}">انتهيت! قيّم الكتاب</button>`}</div>`;
    const apply = () => { $('page').style.fontSize = prefs.size + 'px'; $('page').className = prefs.theme; draft.set('reader', prefs); };
    $('smaller').onclick = () => { prefs.size = Math.max(16, prefs.size - 2); apply(); };
    $('bigger').onclick = () => { prefs.size = Math.min(32, prefs.size + 2); apply(); };
    $('paper').onclick = () => { const t = ['', 'sepia', 'night']; prefs.theme = t[(t.indexOf(prefs.theme) + 1) % 3]; apply(); };
    $('jump').onchange = () => go(`/read/${id}/${$('jump').value}`);
    apply();
}

// إنشاء وتعديل الكتاب
async function renderBookForm(el, id) {
    if (!currentUser) return needLogin(el);
    const book = id ? await getBook(id) : null;
    if (id && (!book || !canEdit(book))) return go('/');
    const selected = new Set(book?.genres || []);
    el.innerHTML = `<div class="box"><h2>${book ? '✏️ تعديل الكتاب' : '📖 كتاب جديد'}</h2>
        <input id="title" class="field" maxlength="150" placeholder="العنوان" value="${esc(book?.title)}">
        <textarea id="desc" class="field" rows="4" maxlength="3000" placeholder="الوصف">${esc(book?.description)}</textarea>
        <label>صورة الغلاف (اختياري)</label><input type="file" id="cover" accept="image/*">
        <p>التصنيفات (حتى 5)</p><div class="chips">${GENRES.map(g => `<button type="button" class="chip ${selected.has(g) ? 'active' : ''}" data-genre="${g}">${g}</button>`).join('')}</div>
        <label>حقوق الاستخدام</label><select id="license">${Object.entries(LICENSES).map(([k, v]) => `<option value="${k}" ${book?.license === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <label class="check"><input type="checkbox" id="agree"> العمل من تأليفي أو لدي إذن بنشره، وألتزم <a data-link="/rules">بقواعد المحتوى</a>.</label>
        <button class="btn" id="save">${book ? 'حفظ التعديلات' : 'إنشاء الكتاب وإضافة الفصول'}</button></div>`;
    el.querySelectorAll('[data-genre]').forEach(btn => btn.onclick = () => {
        const g = btn.dataset.genre;
        if (selected.has(g)) selected.delete(g);
        else if (selected.size < 5) selected.add(g);
        else return showToast('5 تصنيفات كحد أقصى');
        btn.classList.toggle('active');
    });
    $('save').onclick = async () => {
        const data = { title: $('title').value.trim(), description: $('desc').value.trim(), genres: [...selected], license: $('license').value };
        if (!data.title || !data.description || !data.genres.length) return showToast('املأ الحقول واختر تصنيفاً');
        if (!$('agree').checked) return showToast('يجب الإقرار بالحقوق وقواعد المحتوى');
        $('save').disabled = true;
        try {
            const file = $('cover').files[0];
            if (file) {
                try { data.coverUrl = await compressCover(file); }
                catch (e) { $('save').disabled = false; return showToast('تعذرت قراءة الصورة، جرّب صورة أخرى'); }
            }
            let bookId = id;
            if (book) {
                const resend = ['rejected', 'hidden'].includes(book.status);
                const change = { ...data, ...(resend ? { status: 'pending', needsReview: true } : book.status ? {} : { status: 'draft' }), updatedAt: FV.serverTimestamp() };
                try { await bookRef(id).update(change); }
                catch (e) {
                    if (e.code !== 'permission-denied' || book.status !== 'approved') throw e;
                    await bookRef(id).update({ ...change, status: 'pending', needsReview: true });
                    showToast('التعديل يحتاج مراجعة قبل ظهوره');
                }
            }
            else {
                const ref = await db.collection('books').add({ coverUrl: '', ...data, authorId: currentUser.uid, authorName: currentUser.username, bookType: 'chapters', status: 'draft', needsReview: false, views: 0, ratingSum: 0, ratingCount: 0, chaptersCount: 0, createdAt: FV.serverTimestamp() });
                bookId = ref.id;
            }
            allBooks = [];
            showToast('تم الحفظ');
            go(book ? '/book/' + bookId : '/chapters/' + bookId);
        } catch (e) { $('save').disabled = false; fail(e, 'تعذر الحفظ'); }
    };
}

async function renderChapters(el, id) {
    const book = await getBook(id);
    if (!book || !canEdit(book)) return go('/');
    const chapters = await getChapters(book, true);
    el.innerHTML = `<div class="box"><h2>فصول: ${esc(book.title)}</h2>
        <button class="btn" data-link="/chapter/${esc(id)}">➕ فصل جديد</button>
        ${['rejected', 'hidden'].includes(book.status) ? `<button class="btn ghost" data-action="submit" data-id="${esc(id)}">إرسال للمراجعة</button>` : ''}
        ${chapters.map(c => `<div class="row-item"><span>${Number(c.number)}. ${esc(c.title)} ${badge(c.status || 'pending')}${['rejected', 'hidden'].includes(c.status) && c.reason ? `<small>السبب: ${esc(c.reason)}</small>` : ''}</span><span><button class="btn ghost" data-link="/chapter/${esc(id)}/${esc(c.id)}">تعديل</button> <button class="btn danger" data-action="delete-chapter" data-id="${esc(id)}" data-chapter="${esc(c.id)}">حذف</button></span></div>`).join('')}
        <button class="btn ghost" data-link="/book/${esc(id)}">رجوع للكتاب</button></div>`;
}

async function renderChapterForm(el, bookId, chapterId) {
    const book = await getBook(bookId);
    if (!book || !canEdit(book)) return go('/');
    const chapters = await getChapters(book, true);
    const chapter = chapters.find(c => c.id === chapterId);
    if (chapterId && !chapter) return go('/chapters/' + bookId);
    const key = `${currentUser.uid}:${bookId}:${chapterId || 'new'}`;
    const saved = draft.get(key);
    const start = saved || chapter || {};
    el.innerHTML = `<div class="box"><h2>${chapter ? 'تعديل الفصل' : 'فصل جديد'}</h2>
        ${saved ? '<p>📝 استعدنا مسودة غير محفوظة. <button class="btn ghost" id="discard">تجاهلها</button></p>' : ''}
        <input id="chTitle" class="field" maxlength="200" placeholder="عنوان الفصل" value="${esc(start.title)}">
        <textarea id="chContent" class="field" rows="15" placeholder="اكتب أو الصق النص هنا...">${esc(start.content)}</textarea>
        <p id="count"></p>
        <button class="btn" id="save">حفظ الفصل</button> <button class="btn ghost" data-link="/chapters/${esc(bookId)}">رجوع</button></div>`;
    const count = () => $('count').textContent = `${$('chContent').value.length.toLocaleString('en')} / ${MAX_CHAPTER.toLocaleString('en')} حرف`;
    count();
    el.querySelector('.box').oninput = () => { count(); draft.set(key, { title: $('chTitle').value, content: $('chContent').value }); };
    if (saved) $('discard').onclick = () => { draft.del(key); route(); };
    $('save').onclick = async () => {
        const title = $('chTitle').value.trim(), content = $('chContent').value.trim();
        if (!title || !content) return showToast('املأ العنوان والمحتوى');
        if (content.length > MAX_CHAPTER) return showToast('الفصل طويل جداً، قسّمه إلى فصلين');
        $('save').disabled = true;
        try {
            const col = bookRef(bookId).collection('chapters');
            const batch = db.batch();
            const ref = chapter ? col.doc(chapterId) : col.doc();
            const number = chapter ? chapter.number : chapters.reduce((m, c) => Math.max(m, c.number), 0) + 1;
            const unpublished = !book.status || book.status === 'draft';
            const save = status => {
                const batch = db.batch();
                if (chapter) batch.update(ref, { title, content, status });
                else batch.set(ref, { number, title, content, status, createdAt: FV.serverTimestamp() });
                const change = { updatedAt: FV.serverTimestamp() };
                if (!chapter) change.chaptersCount = chapters.length + 1;
                if (status === 'pending') change.needsReview = true;
                // أول فصل ينشر الكتاب
                if (unpublished) change.status = status;
                batch.update(bookRef(bookId), change);
                return batch.commit();
            };
            let status = chapter && chapter.status !== 'approved' ? 'pending' : 'approved';
            try { await save(status); }
            catch (e) {
                if (e.code !== 'permission-denied' || status === 'pending') throw e;
                status = 'pending';
                await save(status);
            }
            allBooks = [];
            draft.del(key);
            showToast(status === 'approved' ? '✓ نُشر الفصل' : 'حُفظ الفصل وأُرسل للمراجعة');
            go('/chapters/' + bookId);
        } catch (e) { $('save').disabled = false; fail(e, 'تعذر الحفظ، نصك محفوظ كمسودة'); }
    };
}

async function renderPublish(el) {
    if (!currentUser) return needLogin(el);
    const books = await booksByAuthor(currentUser.uid);
    const followers = await db.collection('followers').where('authorId', '==', currentUser.uid).get();
    el.innerHTML = `<h2>لوحة النشر</h2>
        <div class="box row"><span>📚 الكتب: ${books.length}</span><span>👁️ المشاهدات: ${books.reduce((s, b) => s + (b.views || 0), 0)}</span><span>👥 المتابعون: ${followers.size}</span></div>
        <p><button class="btn" data-link="/create-book">📖 كتاب جديد</button></p>
        ${books.map(b => `<div class="row-item"><span><strong>${esc(b.title)}</strong> ${badge(b.status)}<br>فصول: ${Number(b.chaptersCount) || 0}</span><span><button class="btn ghost" data-link="/book/${esc(b.id)}">فتح</button> <button class="btn ghost" data-link="/chapters/${esc(b.id)}">الفصول</button></span></div>`).join('')}`;
}

async function renderAuthor(el, uid) {
    const names = await db.collection('usernames').where('uid', '==', uid).limit(1).get();
    const books = await booksByAuthor(uid);
    const name = names.docs[0]?.id || books[0]?.authorName;
    if (!name) return go('/');
    const p = await getProfile(uid);
    el.innerHTML = `<div class="box" style="text-align:center">${avatarHtml(p, name)}<h2>${esc(name)}</h2>
        <p class="pre">${esc(p.bio) || '<span class="muted">لم يضف هذا العضو نبذة بعد.</span>'}</p>
        <p>📚 ${books.length} كتب</p>
        ${currentUser?.uid === uid ? '<button class="btn ghost" data-link="/profile">✏️ تعديل ملفي</button>' : ''}
        ${isStaff && currentUser.uid !== uid && (p.bio || p.avatar) ? `<button class="link" data-action="clear-profile" data-id="${esc(uid)}">إزالة ملف مخالف</button>` : ''}
        ${currentUser && currentUser.uid !== uid ? `<button class="btn" data-action="follow" data-id="${esc(uid)}" data-name="${esc(name)}">${userFollowings.includes(uid) ? 'إلغاء المتابعة' : 'متابعة'}</button>` : ''}
        </div><h3>كتب الكاتب</h3>${grid(books)}`;
}

async function getProfile(uid) {
    try {
        const p = await db.collection('profiles').doc(uid).get();
        return p.exists ? p.data() : { bio: '', avatar: '' };
    } catch (e) { console.error(e); return { bio: '', avatar: '' }; }
}
const avatarHtml = (p, name) => /^data:image\/(jpeg|webp);base64,/.test(p.avatar || '')
    ? `<img class="avatar big" src="${esc(p.avatar)}" alt="">` : `<span class="avatar big">${esc([...String(name)][0])}</span>`;

async function renderProfile(el) {
    if (!currentUser) return needLogin(el);
    const uid = currentUser.uid, p = await getProfile(uid);
    el.innerHTML = `<div class="box" style="text-align:center">${avatarHtml(p, currentUser.username)}<h2>${esc(currentUser.username)}</h2><button class="btn ghost" data-link="/author/${esc(uid)}">عرض ملفي كما يراه الآخرون</button></div>
        <div class="box"><h3>تعديل الملف الشخصي</h3>
        <label>الاسم الظاهر</label><input id="pName" maxlength="30" value="${esc(currentUser.username)}">
        <label>نبذة عنك</label><textarea id="pBio" rows="4" maxlength="500" placeholder="من أنت؟ وماذا تحب أن تكتب أو تقرأ؟">${esc(p.bio)}</textarea>
        <label>الصورة الشخصية</label><input type="file" id="pAvatar" accept="image/*">
        <label class="check"><input type="checkbox" id="pRemove"> إزالة صورتي الحالية</label>
        <button class="btn" id="pSave">حفظ</button><p class="muted">بريدك (${esc(currentUser.email)}) لا يظهر لأي عضو آخر.</p></div>
        <div class="box"><button class="btn ghost" data-action="logout">تسجيل الخروج</button></div>
        <div class="box"><h3>حذف الحساب</h3><p>يحذف حسابك وكتبك وفصولك وتعليقاتك نهائياً.</p><input type="password" id="delPass" placeholder="أدخل كلمة المرور للتأكيد"><button class="btn danger" data-action="delete-account">حذف حسابي وبياناتي</button></div>`;
    $('pSave').onclick = async () => {
        const name = $('pName').value.trim(), bio = $('pBio').value.trim(), file = $('pAvatar').files[0];
        if (name.length < 2 || name.length > 30 || name.includes('/') || /^(\.\.?|__.*__)$/.test(name)) return showToast('الاسم من 2 إلى 30 حرفاً وبدون /');
        $('pSave').disabled = true;
        try {
            let avatar = $('pRemove').checked ? '' : p.avatar || '';
            if (file) avatar = await compressCover(file, 1);
            const old = currentUser.username;
            if (name !== old) {
                if ((await db.collection('usernames').doc(name).get()).exists) { $('pSave').disabled = false; return showToast('هذا الاسم مستخدم'); }
                const batch = db.batch();
                batch.set(db.collection('usernames').doc(name), { uid });
                batch.delete(db.collection('usernames').doc(old));
                batch.update(db.collection('users').doc(uid), { username: name });
                await batch.commit();
                currentUser.username = name;
            }
            // يشمل كتباً بقي عليها اسم قديم من محاولة سابقة
            for (const b of await booksByAuthor(uid)) if (b.authorName !== name) await bookRef(b.id).update({ authorName: name });
            await db.collection('profiles').doc(uid).set({ bio, avatar, updatedAt: FV.serverTimestamp() });
            allBooks = [];
            updateSidebar();
            showToast('✓ حُفظ ملفك');
            await route();
        } catch (e) { $('pSave').disabled = false; fail(e, 'تعذر حفظ الملف'); }
    };
}

function renderAbout(el) {
    const box = (icon, t, p) => `<div class="box feature"><i class="fas ${icon}"></i><h3>${t}</h3><p>${p}</p></div>`;
    const faq = (q, a) => `<details class="box"><summary>${q}</summary><p>${a}</p></details>`;
    el.innerHTML = `<div class="cta"><h1>عالم بين سطور</h1><p>بيت للهواة قبل المحترفين: مكان يكتب فيه كل عضو حكايته، ويجد من يقرأها.</p></div>
        <div class="box"><h3>حكايتنا</h3><p>بدأنا مجتمعاً على فيسبوك لمحبي كتابة الروايات. المنشورات تضيع مع الوقت، والفصول تتفرق، والقارئ يتعب في البحث. لذلك أنشأنا «عالم بين سطور»: لكل كتاب صفحته، ولكل فصل مكانه، ولكل كاتب رفّه الخاص.</p></div>
        ${box('fa-feather-alt', 'للكاتب', 'أنشئ كتابك، أضف غلافاً، وانشر فصلاً فصلاً. عدّل متى شئت، ومسودتك تُحفظ في جهازك أثناء الكتابة.')}
        ${box('fa-book-reader', 'للقارئ', 'اقرأ بلا تحميل، كبّر الخط وغيّر لون الصفحة، واحفظ كتبك المفضلة وتابع من حيث توقفت.')}
        ${box('fa-comments', 'للمجتمع', 'قيّم، علّق بلطف، وتابع الكتّاب الذين تحبهم. كلمة تشجيع قد تجعل كاتباً يكمل روايته.')}
        <h2>كيف أنشر؟</h2><ol class="box steps"><li>أنشئ حساباً باسمك الأدبي.</li><li>اضغط «انشر» وأدخل العنوان والوصف والتصنيف.</li><li>أضف الفصل الأول: اكتبه أو الصقه.</li><li>شارك رابط كتابك مع الأصدقاء.</li></ol>
        <div class="buttons"><button class="btn ghost grow" data-link="/rules">سياسة المحتوى</button><button class="btn ghost grow" data-link="/privacy">الخصوصية والحقوق</button></div>
        <h2>أسئلة شائعة</h2>${faq('هل النشر مجاني؟', 'نعم، القراءة والنشر مجانيان.')}${faq('هل أحتاج ملف PDF؟', 'لا، يكفي النص.')}${faq('هل أستطيع تعديل كتابي بعد نشره؟', 'نعم، يمكنك تعديل الكتاب وفصوله أو حذفها من صفحة الكتاب.')}
        <div class="buttons"><button class="btn grow" data-link="/explore">ابدأ القراءة</button><button class="btn ghost grow" data-link="/create-book">ابدأ الكتابة</button></div>`;
}

// ---------- السياسات ----------
const policy = (title, parts) => `<h1>${title}</h1>${parts.map(([h, items]) => `<div class="box"><h3>${h}</h3><ul class="steps">${items.map(t => `<li>${t}</li>`).join('')}</ul></div>`).join('')}`;
function renderPrivacy(el) {
    el.innerHTML = policy('سياسة الخصوصية وحقوق المؤلف', [
        ['ما نجمعه', ['البريد الإلكتروني وكلمة المرور (تديرها خدمة Firebase ولا يطلع عليها المشرفون في الموقع).', 'اسمك المستعار، وكتبك، وتعليقاتك، وتقييماتك، ومفضلتك، ومتابعاتك، وبلاغاتك.', 'يحفظ متصفحك مسوداتك وإعدادات القراءة على جهازك.']],
        ['كيف نستخدمه ونحميه', ['لتشغيل حسابك وعرض أعمالك ومراجعتها فقط، ولا نبيعه.', 'البيانات مستضافة في Google Firebase، والوصول إليها محكوم بقواعد حماية.', 'العامة يرون اسمك المستعار ونبذتك وصورتك (إن أضفتها) وأعمالك المنشورة وتعليقاتك. بريدك ومفضلتك خاصة.', 'يحتفظ مديرو المشروع التقنيون بإمكانية الوصول لقاعدة البيانات لإدارتها.']],
        ['حذف بياناتك', ['من صفحة حسابك تستطيع حذف الحساب وكتبك وتعليقاتك وبياناتك.', 'تبقى متوسطات التقييم دون هوية، وسجل الإجراءات الإدارية لأغراض المساءلة.']],
        ['حقوق المؤلف', ['العمل ملك لصاحبه، ونشره هنا يمنح المنصة حق عرضه فقط.', 'لا يعدّل المشرفون نص أي عمل؛ يقبلونه أو يرفضونه أو يخفونه مع ذكر السبب.', 'يمنع نسخ الأعمال أو إعادة نشرها دون إذن صاحبها. نعطّل النسخ في صفحة القراءة، لكن لا توجد وسيلة تقنية تمنعه تماماً.', 'إن رأيت عملك منشوراً دون إذنك فاستخدم «الإبلاغ عن مخالفة».']]
    ]);
}
function renderRules(el) {
    el.innerHTML = policy('سياسة المحتوى', [
        ['ملزمة لكل عضو ومؤلف', ['احترم الدين والقيم الأخلاقية والحياء والآداب العامة.']],
        ['يمنع منعاً باتاً', ['الإساءة إلى الدين أو المقدسات.', 'المحتوى الإباحي والمخل بالحياء.', 'المشاهد والأوصاف الجنسية الصريحة.', 'الترويج للفواحش والسلوكيات المخالفة لقواعد المنصة.', 'الإساءة والتحريض والكراهية والتنمر.', 'انتهاك حقوق الآخرين، ومنها نشر أعمالهم دون إذن.']],
        ['المراجعة والاعتراض', ['تُنشر الأعمال مباشرة، وما تلتقط فيه المصفاة الآلية كلمات صريحة يراجعه مشرف قبل ظهوره.', 'عند الرفض أو الإخفاء يُذكر السبب، ولك أن تعدّل وتعيد الإرسال أو تعترض.', 'يمكن الإبلاغ عن أي كتاب أو فصل، ويعالج المشرفون البلاغات.']]
    ]);
}

// ---------- الإشراف ----------
let reviewCache = {};
const log = (batch, action, target, note = '') => batch.set(db.collection('logs').doc(), { by: currentUser.uid, byName: currentUser.username, action, target, note, createdAt: FV.serverTimestamp() });
async function renderAdmin(el, tab = 'reports') {
    if (!isStaff) return go('/');
    const tabs = [['reports', 'البلاغات'], ['queue', 'قيد المراجعة'], ['logs', 'السجل'], ...(isAdmin ? [['team', 'الفريق']] : [])];
    const head = `<h1>لوحة الإشراف</h1><div class="chips scroll">${tabs.map(([k, v]) => `<button class="chip ${k === tab ? 'active' : ''}" data-link="/admin/${k}">${v}</button>`).join('')}</div>`;
    const none = '<p class="muted">لا شيء هنا 👌</p>';
    let body = '';
    if (tab === 'reports') {
        const snap = await db.collection('reports').where('open', '==', true).limit(30).get();
        const cards = await Promise.all(snap.docs.map(async d => {
            const r = d.data(), book = await getBook(r.bookId);
            let chapter = null;
            if (book && r.chapterId) {
                const c = await bookRef(book.id).collection('chapters').doc(r.chapterId).get();
                if (c.exists) chapter = c.data();
            }
            const btn = (what, label, cls) => `<button class="btn ${cls}" data-action="resolve" data-what="${what}" data-id="${esc(d.id)}" data-book="${esc(r.bookId)}" data-chapter="${esc(r.chapterId || '')}">${label}</button>`;
            return `<div class="box"><strong>${book ? esc(book.title) : 'كتاب محذوف'}${chapter ? ` — الفصل ${Number(chapter.number)}: ${esc(chapter.title)}` : ''}</strong>
                <p class="pre"><b>البلاغ:</b> ${esc(r.reason)}</p>
                ${chapter ? `<details><summary>عرض الفصل المبلّغ عنه</summary><p class="pre">${esc(chapter.content)}</p></details>` : book ? `<a data-link="/book/${esc(book.id)}">فتح الكتاب</a>` : ''}
                <div class="buttons">${chapter ? btn('chapter', 'إخفاء الفصل', 'danger') : ''}${book && !r.chapterId ? btn('book', 'إخفاء الكتاب', 'danger') : ''}${btn('dismiss', 'لا مخالفة', 'ghost')}</div></div>`;
        }));
        body = (cards.join('') || none) + (isAdmin ? '<div class="box"><p class="muted">مرة واحدة بعد التحديث:</p><button class="btn ghost" data-action="publish-old">نشر الكتب القديمة</button></div>' : '');
    } else if (tab === 'queue') {
        const list = (await db.collection('books').where('needsReview', '==', true).get()).docs.map(toBook);
        body = `<div class="box">${list.map(b => `<div class="row-item" data-link="/review/${esc(b.id)}"><div><strong>${esc(b.title)}</strong><small>${esc(b.authorName)}${b.appeal ? ' · لديه اعتراض' : ''}</small></div>${badge(b.status)}</div>`).join('') || none}</div>`;
    } else if (tab === 'logs') {
        const snap = await db.collection('logs').orderBy('createdAt', 'desc').limit(100).get();
        body = `<div class="box">${snap.docs.map(d => { const l = d.data(); return `<div class="row-item"><div><strong>${esc(l.byName)}: ${esc(l.action)}</strong><small>${esc(l.target)} ${esc(l.note)} · ${dateOf(l.createdAt)}</small></div></div>`; }).join('') || none}</div>`;
    } else if (tab === 'team' && isAdmin) {
        const snap = await db.collection('moderators').get();
        body = `<div class="box">${snap.docs.map(d => `<div class="row-item"><div><strong>${esc(d.data().name)}</strong></div><button class="btn danger" data-action="remove-mod" data-id="${esc(d.id)}">إزالة</button></div>`).join('') || none}</div><input id="modName" placeholder="اسم المستخدم للمشرف الجديد"><button class="btn" data-action="add-mod">إضافة مشرف</button>`;
    }
    el.innerHTML = head + body;
}

async function renderReview(el, id) {
    if (!isStaff) return go('/');
    const book = await getBook(id);
    if (!book) return go('/admin');
    const chapters = await getChapters(book, true);
    reviewCache = { book, chapters };
    el.innerHTML = `<div class="box">${badge(book.status)}<h1>${esc(book.title)}</h1><p>${esc(book.authorName)} · ${(book.genres || []).map(esc).join('، ')}</p>${coverHtml(book, 'detail-cover')}<p class="pre">${esc(book.description)}</p>${book.appeal ? `<p class="box pre"><b>اعتراض المؤلف:</b> ${esc(book.appeal)}</p>` : ''}
        <div class="buttons"><button class="btn grow" data-action="decide" data-status="approved">قبول الكتاب</button><button class="btn danger grow" data-action="decide" data-status="rejected">رفض</button></div></div>
        ${chapters.map(c => `<details class="box"><summary>${Number(c.number)}. ${esc(c.title)}</summary><p class="pre">${esc(c.content)}</p></details>`).join('')}`;
}

// ---------- الإجراءات ----------
async function removeBook(id) {
    for (const name of ['chapters', 'comments']) {
        const snap = await bookRef(id).collection(name).get();
        for (const d of snap.docs) await d.ref.delete();
    }
    await bookRef(id).delete();
}

const actions = {
    async submit({ id }) {
        const book = await getBook(id);
        const chapters = await getChapters(book, true);
        if (!chapters.length) return showToast('أضف فصلاً واحداً على الأقل قبل الإرسال');
        await bookRef(id).update({ status: 'pending', needsReview: true, updatedAt: FV.serverTimestamp() });
        showToast('أُرسل للمراجعة'); await route();
    },
    async appeal({ id }) {
        const text = prompt('اكتب اعتراضك:')?.trim();
        if (!text) return;
        await bookRef(id).update({ appeal: text.slice(0, 1000), needsReview: true, updatedAt: FV.serverTimestamp() });
        showToast('وصل اعتراضك للمشرفين');
    },
    async report({ id, chapter = '' }) {
        const reason = prompt('ما المخالفة؟')?.trim();
        if (!reason) return;
        await track(id);
        await db.collection('reports').doc(`${currentUser.uid}_${id}_${chapter}`).set({ bookId: id, chapterId: chapter, uid: currentUser.uid, reason: reason.slice(0, 1000), open: true, createdAt: FV.serverTimestamp() });
        await db.collection('users').doc(currentUser.uid).collection('activity').doc(id).set({ at: FV.serverTimestamp(), reports: FV.arrayUnion(chapter) }, { merge: true });
        showToast('وصل بلاغك للمشرفين، شكراً');
    },
    async decide({ status }) {
        const { book, chapters } = reviewCache;
        let reason = '';
        if (status !== 'approved') { reason = prompt('سبب القرار (يظهر للمؤلف):')?.trim().slice(0, 500); if (!reason) return; }
        const batch = db.batch();
        // كتاب منشور وصل بسبب فصل معدّل: الرفض يخص الفصل فقط ولا يخفي الكتاب
        if (book.status === 'approved' && status === 'rejected') {
            chapters.filter(c => c.status === 'pending').forEach(c => batch.update(bookRef(book.id).collection('chapters').doc(c.id), { status: 'hidden', reason }));
            batch.update(bookRef(book.id), { needsReview: false, appeal: '' });
            log(batch, 'رفض تعديل فصل', book.title, reason);
            await batch.commit();
            return go('/admin/queue');
        }
        batch.update(bookRef(book.id), { status, reason, needsReview: false, appeal: '', reviewedAt: FV.serverTimestamp() });
        if (status === 'approved') chapters.filter(c => c.status !== 'approved' && c.status !== 'hidden').forEach(c => batch.update(bookRef(book.id).collection('chapters').doc(c.id), { status, reason: '' }));
        log(batch, `${STATUS[status]} كتاب`, book.title, reason);
        await batch.commit();
        allBooks = [];
        go('/admin/queue');
    },
    async resolve({ id, book, chapter, what }) {
        const batch = db.batch();
        if (what !== 'dismiss') {
            const reason = prompt('سبب الإخفاء (يظهر للمؤلف):')?.trim().slice(0, 500);
            if (!reason) return;
            const ref = what === 'chapter' ? bookRef(book).collection('chapters').doc(chapter) : bookRef(book);
            batch.update(ref, { status: 'hidden', reason });
            log(batch, what === 'chapter' ? 'إخفاء فصل' : 'إخفاء كتاب', book, reason);
        } else log(batch, 'رد بلاغ', book);
        batch.update(db.collection('reports').doc(id), { open: false });
        await batch.commit();
        allBooks = [];
        showToast('تم');
        await route();
    },
    async 'clear-profile'({ id }) {
        if (!confirm('إزالة النبذة والصورة؟')) return;
        const batch = db.batch();
        batch.update(db.collection('profiles').doc(id), { bio: '', avatar: '' });
        log(batch, 'إزالة ملف مخالف', id);
        await batch.commit(); await route();
    },
    async 'publish-old'() {
        if (!confirm('نشر كل الكتب القديمة؟')) return;
        showLoader(true);
        const snap = await db.collection('books').get();
        const old = snap.docs.filter(d => !d.data().status);
        for (const d of old) {
            // الفصول أولاً: إن انقطع الاتصال يبقى الكتاب ضمن القديمة ويعاد المحاولة
            const chapters = await d.ref.collection('chapters').get();
            for (const c of chapters.docs) if (!c.data().status) await c.ref.update({ status: 'approved' });
            await d.ref.update({ status: 'approved', needsReview: false });
        }
        allBooks = [];
        showLoader(false);
        showToast(`✓ نُشر ${old.length} كتاب`); await route();
    },
    async 'add-mod'() {
        const name = $('modName').value.trim();
        if (!name || name.includes('/')) return;
        const user = await db.collection('usernames').doc(name).get();
        if (!user.exists) return showToast('لا يوجد مستخدم بهذا الاسم');
        const batch = db.batch();
        batch.set(db.collection('moderators').doc(user.data().uid), { name });
        log(batch, 'إضافة مشرف', name);
        await batch.commit(); await route();
    },
    async 'remove-mod'({ id }) {
        const batch = db.batch();
        batch.delete(db.collection('moderators').doc(id));
        log(batch, 'إزالة مشرف', id);
        await batch.commit(); await route();
    },
    async 'delete-account'() {
        const password = $('delPass').value;
        if (!password) return showToast('أدخل كلمة المرور');
        if (!confirm('سيُحذف حسابك وكل أعمالك نهائياً. متأكد؟')) return;
        const user = auth.currentUser, uid = user.uid;
        try { await user.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(user.email, password)); }
        catch { return showToast('كلمة المرور غير صحيحة'); }
        showLoader(true);
        const wipe = async q => { for (const d of (await q.get()).docs) await d.ref.delete(); };
        for (const b of await booksByAuthor(uid)) await removeBook(b.id);
        const activity = await db.collection('users').doc(uid).collection('activity').get();
        const ratings = [];
        for (const a of activity.docs) {
            await wipe(bookRef(a.id).collection('comments').where('uid', '==', uid)).catch(console.error);
            for (const c of a.data().reports || []) await db.collection('reports').doc(`${uid}_${a.id}_${c}`).delete().catch(() => {});
            ratings.push(db.collection('bookRatings').doc(`${uid}_${a.id}`));
        }
        await wipe(db.collection('followers').where('followerId', '==', uid));
        await wipe(db.collection('followers').where('authorId', '==', uid));
        await db.collection('favorites').doc(uid).delete();
        await db.collection('profiles').doc(uid).delete();
        for (const a of activity.docs) await a.ref.delete();
        const names = await db.collection('usernames').where('uid', '==', uid).get();
        const batch = db.batch();
        ratings.slice(0, 400).forEach(r => batch.delete(r));
        names.docs.forEach(d => batch.delete(d.ref));
        batch.delete(db.collection('users').doc(uid));
        await batch.commit();
        await user.delete();
        location.hash = '/'; location.reload();
    },
    async share({ title }) {
        try {
            if (navigator.share) await navigator.share({ title, url: location.href });
            else { await navigator.clipboard.writeText(location.href); showToast('تم نسخ الرابط'); }
        } catch (e) { if (e.name !== 'AbortError') throw e; }
    },
    async 'delete-comment'({ id, comment }) {
        if (!confirm('حذف التعليق؟')) return;
        await bookRef(id).collection('comments').doc(comment).delete();
        await loadComments(await getBook(id));
    },
    theme() {
        const dark = document.documentElement.classList.toggle('dark');
        draft.set('dark', dark);
    },
    async fav({ id }) {
        if (!currentUser) return location.href = 'login.html';
        const next = userFavorites.includes(id) ? userFavorites.filter(x => x !== id) : [...userFavorites, id];
        await db.collection('favorites').doc(currentUser.uid).set({ books: next });
        userFavorites = next;
        await route();
    },
    async rate({ id, value }) {
        if (!currentUser) return location.href = 'login.html';
        if (rating.busy) return;
        if (!navigator.onLine) return showToast('لا يوجد اتصال، لم يُحفظ التقييم');
        const v = Number(value), status = $('myRating');
        const paint = n => document.querySelectorAll('.rate').forEach(x => x.classList.toggle('on', Number(x.dataset.value) <= n));
        const before = document.querySelectorAll('.rate.on').length;
        rating.busy = true;
        paint(v);
        status.textContent = 'جارٍ حفظ تقييمك...';
        try {
            const rRef = db.collection('bookRatings').doc(`${currentUser.uid}_${id}`);
            await track(id);
            const result = await db.runTransaction(async tx => {
                const book = await tx.get(bookRef(id)), old = await tx.get(rRef), b = book.data();
                const ratingSum = (b.ratingSum || 0) + v - (old.exists ? old.data().value : 0);
                const ratingCount = (b.ratingCount || 0) + (old.exists ? 0 : 1);
                tx.set(rRef, { bookId: id, userId: currentUser.uid, value: v });
                tx.update(bookRef(id), { ratingSum, ratingCount });
                return { ratingSum, ratingCount };
            });
            allBooks = [];
            status.textContent = `✓ حُفظ تقييمك: ${v} من 5`;
            const avg = result.ratingSum / result.ratingCount;
            const head = document.querySelector('.book-hero .avg');
            if (head) { head.style.setProperty('--p', avg * 20 + '%'); $('avgText').textContent = `${avg.toFixed(1)} (${num(result.ratingCount)} تقييم)`; }
        } catch (e) {
            paint(before);
            status.textContent = 'لم يُحفظ التقييم';
            fail(e, 'لم يُحفظ التقييم');
        } finally { rating.busy = false; }
    },
    async follow({ id, name }) {
        const col = db.collection('followers');
        if (userFollowings.includes(id)) {
            const q = await col.where('followerId', '==', currentUser.uid).get();
            await Promise.all(q.docs.filter(d => d.data().authorId === id).map(d => d.ref.delete()));
            userFollowings = userFollowings.filter(x => x !== id);
        } else {
            await col.doc(`${currentUser.uid}_${id}`).set({ authorId: id, followerId: currentUser.uid, authorName: name, followerName: currentUser.username, createdAt: FV.serverTimestamp() });
            userFollowings.push(id);
        }
        await route();
    },
    async more() {
        await loadBooks(false);
        await route();
    },
    async 'delete-book'({ id }) {
        if (!confirm('حذف الكتاب وكل فصوله نهائياً؟')) return;
        await removeBook(id);
        allBooks = [];
        showToast('تم حذف الكتاب');
        go('/publish');
    },
    async 'delete-chapter'({ id, chapter }) {
        if (!confirm('حذف الفصل نهائياً؟')) return;
        await bookRef(id).collection('chapters').doc(chapter).delete();
        const book = await getBook(id);
        const left = (await getChapters(book, true)).length;
        await bookRef(id).update({ chaptersCount: left });
        await route();
    },
    async logout() { await auth.signOut(); location.hash = '/'; location.reload(); }
};

// ---------- التنقل (hash يعمل على GitHub Pages) ----------
const routes = [
    [/^\/$/, 'homePage', renderHome],
    [/^\/explore(?:\/([^/]+))?$/, 'explorePage', renderExplore],
    [/^\/library$/, 'libraryPage', renderLibrary],
    [/^\/publish$/, 'publishPage', renderPublish],
    [/^\/profile$/, 'profilePage', renderProfile],
    [/^\/about$/, 'aboutPage', renderAbout],
    [/^\/privacy$/, '', renderPrivacy],
    [/^\/rules$/, '', renderRules],
    [/^\/admin(?:\/(\w+))?$/, '', renderAdmin],
    [/^\/review\/([^/]+)$/, '', renderReview],
    [/^\/create-book$/, 'createBookPage', el => renderBookForm(el)],
    [/^\/edit-book\/([^/]+)$/, 'createBookPage', renderBookForm],
    [/^\/book\/([^/]+)$/, 'bookDetailPage', renderBook],
    [/^\/read\/([^/]+)(?:\/([^/]+))?$/, 'readerPage', renderReader],
    [/^\/chapters\/([^/]+)$/, 'manageChaptersPage', renderChapters],
    [/^\/chapter\/([^/]+)(?:\/([^/]+))?$/, 'addChapterPage', renderChapterForm],
    [/^\/author\/([^/]+)$/, 'authorPage', renderAuthor]
];

let lastPath = null;
async function route() {
    const path = location.hash.slice(1) || '/';
    const found = routes.find(r => r[0].test(path));
    if (!found) return go('/');
    const [regex, , render] = found;
    const mine = ++renderId;
    const y = path === lastPath ? window.scrollY : 0;
    lastPath = path;
    showLoader(true);
    const el = document.createElement('div');
    $('view').replaceChildren(el);
    window.scrollTo(0, 0);
    document.querySelectorAll('.bottom-nav [data-link]').forEach(n => n.classList.toggle('active', n.dataset.link === path));
    try { await render(el, ...path.match(regex).slice(1)); }
    catch (e) { fail(e, 'تعذر تحميل الصفحة'); el.innerHTML = empty('fa-triangle-exclamation', 'تعذر تحميل الصفحة', 'تأكد من الاتصال ثم حاول مجدداً.', '/', 'الرئيسية'); }
    if (mine === renderId) { showLoader(false); window.scrollTo(0, y); }
}

const openSidebar = () => { $('sidebar').classList.add('open'); $('sidebarOverlay').classList.add('active'); };
const closeSidebar = () => { $('sidebar').classList.remove('open'); $('sidebarOverlay').classList.remove('active'); };

// مستمع واحد لكل الأزرار
document.addEventListener('click', async e => {
    const el = e.target.closest('[data-action],[data-link]');
    if (!el) return;
    e.preventDefault();
    if (el.dataset.action) {
        try { await actions[el.dataset.action](el.dataset); } catch (err) { fail(err); }
    } else {
        closeSidebar();
        go(el.dataset.link);
    }
});
$('menuToggle').onclick = openSidebar;
$('closeSidebar').onclick = closeSidebar;
$('sidebarOverlay').onclick = closeSidebar;

function updateSidebar() {
    $('profileNavLink').innerHTML = currentUser
        ? `<div class="nav-link" data-link="/profile"><i class="fas fa-user-circle"></i> ${esc(currentUser.username)}</div>`
        : '<a class="nav-link" href="login.html"><i class="fas fa-sign-in-alt"></i> دخول / حساب جديد</a>';
    $('adminNavLink').innerHTML = isStaff ? '<div class="nav-link" data-link="/admin"><i class="fas fa-shield-alt"></i> لوحة الإشراف</div>' : '';
    $('logoutSidebar').innerHTML = currentUser ? '<div class="nav-link" data-action="logout"><i class="fas fa-sign-out-alt"></i> تسجيل الخروج</div>' : '';
}

async function ensureProfile(uid) {
    const ref = db.collection('users').doc(uid);
    const user = await ref.get();
    if (user.exists && user.data().username) return user.data().username;
    const name = 'كاتب-' + uid.slice(0, 6);
    const batch = db.batch();
    batch.set(db.collection('usernames').doc(name), { uid });
    batch.set(ref, { username: name, createdAt: FV.serverTimestamp() });
    await batch.commit();
    return name;
}
async function loadUserData() {
    const uid = currentUser.uid;
    currentUser.username = currentUser.displayName || 'كاتب';
    const safe = p => p.catch(e => { console.error(e); return null; });
    const [name, fav, follows, admin, mod] = await Promise.all([
        safe(ensureProfile(uid)),
        safe(db.collection('favorites').doc(uid).get()),
        safe(db.collection('followers').where('followerId', '==', uid).get()),
        safe(db.collection('admins').doc(uid).get()),
        safe(db.collection('moderators').doc(uid).get())
    ]);
    if (name) currentUser.username = name;
    userFavorites = fav?.exists ? fav.data().books || [] : [];
    userFollowings = follows ? follows.docs.map(d => d.data().authorId) : [];
    isAdmin = !!admin?.exists;
    isStaff = isAdmin || !!mod?.exists;
}

if (draft.get('dark')) document.documentElement.classList.add('dark');
window.addEventListener('hashchange', route);
auth.onAuthStateChanged(async user => {
    currentUser = user;
    isAdmin = false; isStaff = false; allBooks = []; userFavorites = []; userFollowings = [];
    try { if (user) await loadUserData(); } catch (e) { fail(e); }
    updateSidebar();
    route();
});
