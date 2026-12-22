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

let currentUser = null, isAdmin = false;
let allBooks = [], lastDoc = null, hasMore = true;
let userFavorites = [], userFollowings = [];
let renderId = 0;
const viewed = new Set();

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const go = path => { if (location.hash === '#' + path) route(); else location.hash = path; };
const canEdit = book => currentUser && (book.authorId === currentUser.uid || isAdmin);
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
function fail(e, msg = 'حدث خطأ، حاول مرة أخرى') {
    console.error(e);
    showToast(e?.code === 'permission-denied' ? 'ليست لديك صلاحية لهذا الإجراء' : msg);
}

// المسودات تحفظ في المتصفح حتى لا يضيع النص
const draft = {
    get(k) { try { return JSON.parse(localStorage.getItem('wbl:' + k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem('wbl:' + k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem('wbl:' + k); } catch {} }
};

// تصغير الغلاف داخل المتصفح (بدون Firebase Storage)
async function compressCover(file) {
    const url = URL.createObjectURL(file);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        for (const [w, q] of [[300, .75], [260, .65], [220, .55], [180, .5]]) {
            const h = w * 1.5;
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

function card(book) {
    const fav = userFavorites.includes(book.id);
    const r = rating(book);
    const stars = [1,2,3,4,5].map(i => `<i class="fas fa-star" style="color:${i <= Math.round(r) ? '#fbbf24' : '#d1d5db'}"></i>`).join('');
    const heart = currentUser ? `<div class="favorite-icon ${fav ? 'active' : ''}" data-action="fav" data-id="${esc(book.id)}"><i class="fas fa-heart"></i></div>` : '';
    return `<div class="book-card" data-link="/book/${esc(book.id)}">${coverHtml(book, 'card-cover', heart)}
        <div class="card-info"><div class="card-title">${esc(book.title)}</div>
        <div class="card-author" data-link="/author/${esc(book.authorId)}">${esc(book.authorName)}</div>
        <div class="rating-stars">${stars} (${r.toFixed(1)})</div></div></div>`;
}
const grid = (books, empty = 'لا توجد كتب') => books.length ? `<div class="books-grid">${books.map(card).join('')}</div>` : `<p>${empty}</p>`;

async function loadBooks(reset) {
    if (reset) { lastDoc = null; hasMore = true; }
    let q = db.collection('books').orderBy('createdAt', 'desc').limit(PAGE_SIZE);
    if (lastDoc) q = q.startAfter(lastDoc);
    const snap = await q.get();
    const books = snap.docs.map(toBook);
    allBooks = reset ? books : [...allBooks, ...books];
    if (snap.docs.length) lastDoc = snap.docs[snap.docs.length - 1];
    hasMore = snap.docs.length === PAGE_SIZE;
}
async function getBook(id) {
    const snap = await bookRef(id).get();
    return snap.exists ? toBook(snap) : null;
}
async function booksByAuthor(uid) {
    const snap = await db.collection('books').where('authorId', '==', uid).get();
    return snap.docs.map(toBook).sort((a, b) => millis(b) - millis(a));
}
async function getChapters(bookId) {
    const snap = await bookRef(bookId).collection('chapters').orderBy('number').get();
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
const moreBtn = () => hasMore ? '<div style="text-align:center;margin-top:1.5rem"><button class="btn-outline" data-action="more">تحميل المزيد</button></div>' : '';

// ---------- الصفحات ----------
async function renderHome(el) {
    if (!allBooks.length) await loadBooks(true);
    el.innerHTML = `<h2>📚 أحدث الكتب</h2>${grid(allBooks)}${moreBtn()}`;
}

async function renderExplore(el) {
    if (!allBooks.length) await loadBooks(true);
    let genre = 'الكل';
    el.innerHTML = `<input id="search" class="auth-input" placeholder="🔍 بحث بالعنوان أو الكاتب...">
        <div class="filter-bar">${['الكل', ...GENRES].map(g => `<button class="filter-chip" data-genre="${g}">${g}</button>`).join('')}</div>
        <div id="exploreGrid"></div>${moreBtn()}`;
    const draw = () => {
        const s = $('search').value.trim().toLowerCase();
        $('exploreGrid').innerHTML = grid(allBooks.filter(b =>
            (genre === 'الكل' || b.genres?.includes(genre)) &&
            (!s || `${b.title} ${b.authorName}`.toLowerCase().includes(s))));
    };
    $('search').oninput = draw;
    el.querySelectorAll('[data-genre]').forEach(btn => btn.onclick = () => { genre = btn.dataset.genre; draw(); });
    draw();
}

async function renderLibrary(el) {
    if (!currentUser) return needLogin(el);
    const books = (await Promise.all(userFavorites.map(id => allBooks.find(b => b.id === id) || getBook(id)))).filter(Boolean);
    el.innerHTML = `<h2>مكتبتي</h2>${grid(books, 'لا توجد كتب مفضلة')}`;
}

function needLogin(el) {
    el.innerHTML = '<div class="panel"><p>سجل دخولك للمتابعة</p><a class="btn-primary" href="login.html">تسجيل الدخول</a></div>';
}

async function renderBook(el, id) {
    const book = await getBook(id);
    if (!book) return go('/');
    if (!viewed.has(id)) {
        viewed.add(id);
        bookRef(id).update({ views: FV.increment(1) }).catch(console.error);
    }
    const chapters = book.bookType === 'pdf' ? [] : await getChapters(id);
    let mine = 0;
    if (currentUser) {
        const r = await db.collection('bookRatings').doc(`${currentUser.uid}_${id}`).get();
        if (r.exists) mine = r.data().value;
    }
    const list = chapters.map(c => `<div class="chapter-item" data-link="/read/${esc(id)}/${esc(c.id)}"><span>📖 الفصل ${Number(c.number)}: ${esc(c.title)}</span><i class="fas fa-arrow-left"></i></div>`).join('') || (book.bookType === 'pdf' ? '' : '<p>لا توجد فصول بعد</p>');
    el.innerHTML = `<div class="panel">
        <div class="book-head">${coverHtml(book, 'detail-cover')}<div>
            <h1>${esc(book.title)}</h1>
            <p><span class="author-link" data-link="/author/${esc(book.authorId)}">✍️ ${esc(book.authorName)}</span></p>
            <div>${(book.genres || []).map(g => `<span class="filter-chip">${esc(g)}</span>`).join(' ')}</div>
            <p>⭐ ${rating(book).toFixed(1)} | 👁️ ${Number(book.views) || 0}</p>
            <p class="pre">${esc(book.description)}</p>
            <button class="btn-primary" data-link="/read/${esc(id)}">ابدأ القراءة</button>
            ${currentUser ? `<button class="btn-outline" data-action="fav" data-id="${esc(id)}">❤️ ${userFavorites.includes(id) ? 'أزل من المفضلة' : 'أضف للمفضلة'}</button>` : ''}
        </div></div>
        ${canEdit(book) ? `<div class="actions"><button class="btn-outline" data-link="/edit-book/${esc(id)}">✏️ تعديل الكتاب</button><button class="btn-outline" data-link="/chapters/${esc(id)}">📑 إدارة الفصول</button><button class="btn-danger" data-action="delete-book" data-id="${esc(id)}">🗑️ حذف الكتاب</button></div>` : ''}
        <hr><h3>التقييم</h3><div>${[1,2,3,4,5].map(i => `<i class="fas fa-star rate" data-action="rate" data-id="${esc(id)}" data-value="${i}" style="color:${i <= mine ? '#fbbf24' : '#d1d5db'}"></i>`).join('')}</div>
        <h3>الفصول</h3>${list}</div>`;
}

async function renderReader(el, id, chapterId) {
    const book = await getBook(id);
    if (!book) return go('/');
    const back = `<button class="btn-outline" data-link="/book/${esc(id)}">العودة</button>`;
    if (book.bookType === 'pdf') {
        const url = /^https:\/\//.test(book.pdfUrl || '') ? book.pdfUrl : '';
        el.innerHTML = `<iframe src="${esc(url)}" width="100%" style="height:85vh"></iframe>${back}`;
        return;
    }
    const chapters = await getChapters(id);
    if (!chapters.length) { showToast('لا توجد فصول'); return go('/book/' + id); }
    const i = chapterId ? chapters.findIndex(c => c.id === chapterId) : 0;
    if (i < 0) return go('/book/' + id);
    const c = chapters[i], prev = chapters[i - 1], next = chapters[i + 1];
    el.innerHTML = `<div class="panel"><div class="row"><h2>${esc(c.title)}</h2>${back}</div>
        <div class="reader-content pre">${esc(c.content)}</div>
        <div class="row">${prev ? `<button class="btn-outline" data-link="/read/${esc(id)}/${esc(prev.id)}">« السابق</button>` : '<span></span>'}${next ? `<button class="btn-outline" data-link="/read/${esc(id)}/${esc(next.id)}">التالي »</button>` : '<span></span>'}</div></div>`;
}

// إنشاء وتعديل الكتاب
async function renderBookForm(el, id) {
    if (!currentUser) return needLogin(el);
    const book = id ? await getBook(id) : null;
    if (id && (!book || !canEdit(book))) return go('/');
    const selected = new Set(book?.genres || []);
    el.innerHTML = `<div class="panel"><h2>${book ? '✏️ تعديل الكتاب' : '📖 كتاب جديد'}</h2>
        <input id="title" class="auth-input" maxlength="150" placeholder="العنوان" value="${esc(book?.title)}">
        <textarea id="desc" class="auth-input" rows="4" maxlength="3000" placeholder="الوصف">${esc(book?.description)}</textarea>
        <label>صورة الغلاف (اختياري)</label><input type="file" id="cover" accept="image/*">
        <p>التصنيفات (حتى 5)</p><div class="filter-bar">${GENRES.map(g => `<button type="button" class="filter-chip ${selected.has(g) ? 'active' : ''}" data-genre="${g}">${g}</button>`).join('')}</div>
        <button class="btn-primary" id="save">${book ? 'حفظ التعديلات' : 'إنشاء الكتاب وإضافة الفصول'}</button></div>`;
    el.querySelectorAll('[data-genre]').forEach(btn => btn.onclick = () => {
        const g = btn.dataset.genre;
        if (selected.has(g)) selected.delete(g);
        else if (selected.size < 5) selected.add(g);
        else return showToast('5 تصنيفات كحد أقصى');
        btn.classList.toggle('active');
    });
    $('save').onclick = async () => {
        const data = { title: $('title').value.trim(), description: $('desc').value.trim(), genres: [...selected] };
        if (!data.title || !data.description || !data.genres.length) return showToast('املأ الحقول واختر تصنيفاً');
        $('save').disabled = true;
        try {
            const file = $('cover').files[0];
            if (file) {
                try { data.coverUrl = await compressCover(file); }
                catch (e) { $('save').disabled = false; return showToast('تعذرت قراءة الصورة، جرّب صورة أخرى'); }
            }
            let bookId = id;
            if (book) await bookRef(id).update({ ...data, updatedAt: FV.serverTimestamp() });
            else {
                const ref = await db.collection('books').add({ coverUrl: '', ...data, authorId: currentUser.uid, authorName: currentUser.username, bookType: 'chapters', views: 0, ratingSum: 0, ratingCount: 0, chaptersCount: 0, createdAt: FV.serverTimestamp() });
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
    const chapters = await getChapters(id);
    el.innerHTML = `<div class="panel"><h2>فصول: ${esc(book.title)}</h2>
        <button class="btn-primary" data-link="/chapter/${esc(id)}">➕ فصل جديد</button>
        ${chapters.map(c => `<div class="chapter-item"><span>${Number(c.number)}. ${esc(c.title)}</span><span><button class="btn-outline" data-link="/chapter/${esc(id)}/${esc(c.id)}">تعديل</button> <button class="btn-danger" data-action="delete-chapter" data-id="${esc(id)}" data-chapter="${esc(c.id)}">حذف</button></span></div>`).join('')}
        <button class="btn-outline" data-link="/book/${esc(id)}">رجوع للكتاب</button></div>`;
}

async function renderChapterForm(el, bookId, chapterId) {
    const book = await getBook(bookId);
    if (!book || !canEdit(book)) return go('/');
    const chapters = await getChapters(bookId);
    const chapter = chapters.find(c => c.id === chapterId);
    if (chapterId && !chapter) return go('/chapters/' + bookId);
    const key = `${currentUser.uid}:${bookId}:${chapterId || 'new'}`;
    const saved = draft.get(key);
    const start = saved || chapter || {};
    el.innerHTML = `<div class="panel"><h2>${chapter ? 'تعديل الفصل' : 'فصل جديد'}</h2>
        ${saved ? '<p>📝 استعدنا مسودة غير محفوظة. <button class="btn-outline" id="discard">تجاهلها</button></p>' : ''}
        <input id="chTitle" class="auth-input" maxlength="200" placeholder="عنوان الفصل" value="${esc(start.title)}">
        <textarea id="chContent" class="auth-input" rows="15" placeholder="اكتب أو الصق النص هنا...">${esc(start.content)}</textarea>
        <p id="count"></p>
        <button class="btn-primary" id="save">حفظ الفصل</button> <button class="btn-outline" data-link="/chapters/${esc(bookId)}">رجوع</button></div>`;
    const count = () => $('count').textContent = `${$('chContent').value.length.toLocaleString('en')} / ${MAX_CHAPTER.toLocaleString('en')} حرف`;
    count();
    el.querySelector('.panel').oninput = () => { count(); draft.set(key, { title: $('chTitle').value, content: $('chContent').value }); };
    if (saved) $('discard').onclick = () => { draft.del(key); route(); };
    $('save').onclick = async () => {
        const title = $('chTitle').value.trim(), content = $('chContent').value.trim();
        if (!title || !content) return showToast('املأ العنوان والمحتوى');
        if (content.length > MAX_CHAPTER) return showToast('الفصل طويل جداً، قسّمه إلى فصلين');
        $('save').disabled = true;
        try {
            const col = bookRef(bookId).collection('chapters');
            if (chapter) await col.doc(chapterId).update({ title, content });
            else {
                const number = chapters.reduce((m, c) => Math.max(m, c.number), 0) + 1;
                await col.add({ number, title, content, createdAt: FV.serverTimestamp() });
                await bookRef(bookId).update({ chaptersCount: chapters.length + 1 });
            }
            draft.del(key);
            showToast('تم الحفظ');
            go('/chapters/' + bookId);
        } catch (e) { $('save').disabled = false; fail(e, 'تعذر الحفظ، نصك محفوظ كمسودة'); }
    };
}

async function renderPublish(el) {
    if (!currentUser) return needLogin(el);
    const books = await booksByAuthor(currentUser.uid);
    const followers = await db.collection('followers').where('authorId', '==', currentUser.uid).get();
    el.innerHTML = `<h2>لوحة النشر</h2>
        <div class="panel row"><span>📚 الكتب: ${books.length}</span><span>👁️ المشاهدات: ${books.reduce((s, b) => s + (b.views || 0), 0)}</span><span>👥 المتابعون: ${followers.size}</span></div>
        <p><button class="btn-primary" data-link="/create-book">📖 كتاب جديد</button></p>
        ${books.map(b => `<div class="chapter-item"><span><strong>${esc(b.title)}</strong><br>فصول: ${Number(b.chaptersCount) || 0}</span><span><button class="btn-outline" data-link="/book/${esc(b.id)}">فتح</button> <button class="btn-outline" data-link="/chapters/${esc(b.id)}">الفصول</button></span></div>`).join('')}`;
}

async function renderAuthor(el, uid) {
    const names = await db.collection('usernames').where('uid', '==', uid).limit(1).get();
    const books = await booksByAuthor(uid);
    const name = names.docs[0]?.id || books[0]?.authorName;
    if (!name) return go('/');
    const followers = await db.collection('followers').where('authorId', '==', uid).get();
    el.innerHTML = `<div class="panel" style="text-align:center"><h2>${esc(name)}</h2>
        <p>📚 ${books.length} كتب | 👥 ${followers.size} متابع</p>
        ${currentUser && currentUser.uid !== uid ? `<button class="btn-primary" data-action="follow" data-id="${esc(uid)}" data-name="${esc(name)}">${userFollowings.includes(uid) ? 'إلغاء المتابعة' : 'متابعة'}</button>` : ''}
        </div><h3>كتب الكاتب</h3>${grid(books)}`;
}

function renderProfile(el) {
    if (!currentUser) return needLogin(el);
    el.innerHTML = `<div class="panel" style="text-align:center"><h2>${esc(currentUser.username)}</h2><p>${esc(currentUser.email)}</p><button class="btn-danger" data-action="logout">تسجيل الخروج</button></div>`;
}

function renderAbout(el) {
    el.innerHTML = '<div class="panel"><h1>عالم بين سطور (WBL)</h1><p>منصة عربية لتمكين الكتّاب والقراء.</p><button class="btn-primary" data-link="/explore">ابدأ القراءة الآن</button></div>';
}

// ---------- الإجراءات ----------
const actions = {
    async fav({ id }) {
        if (!currentUser) return location.href = 'login.html';
        const next = userFavorites.includes(id) ? userFavorites.filter(x => x !== id) : [...userFavorites, id];
        await db.collection('favorites').doc(currentUser.uid).set({ books: next });
        userFavorites = next;
        await route();
    },
    async rate({ id, value }) {
        if (!currentUser) return location.href = 'login.html';
        const v = Number(value);
        const rRef = db.collection('bookRatings').doc(`${currentUser.uid}_${id}`);
        await db.runTransaction(async tx => {
            const [book, old] = [await tx.get(bookRef(id)), await tx.get(rRef)];
            const b = book.data();
            tx.set(rRef, { bookId: id, userId: currentUser.uid, value: v });
            tx.update(bookRef(id), {
                ratingSum: (b.ratingSum || 0) + v - (old.exists ? old.data().value : 0),
                ratingCount: (b.ratingCount || 0) + (old.exists ? 0 : 1)
            });
        });
        allBooks = [];
        showToast('تم التقييم');
        await route();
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
        const y = window.scrollY;
        await loadBooks(false);
        await route();
        window.scrollTo(0, y);
    },
    async 'delete-book'({ id }) {
        if (!confirm('حذف الكتاب وكل فصوله نهائياً؟')) return;
        const chapters = await bookRef(id).collection('chapters').get();
        for (const d of chapters.docs) await d.ref.delete();
        await bookRef(id).delete();
        allBooks = [];
        showToast('تم حذف الكتاب');
        go('/publish');
    },
    async 'delete-chapter'({ id, chapter }) {
        if (!confirm('حذف الفصل نهائياً؟')) return;
        await bookRef(id).collection('chapters').doc(chapter).delete();
        const left = await getChapters(id);
        await bookRef(id).update({ chaptersCount: left.length });
        await route();
    },
    async logout() { await auth.signOut(); location.hash = '/'; location.reload(); }
};

// ---------- التنقل (hash يعمل على GitHub Pages) ----------
const routes = [
    [/^\/$/, 'homePage', renderHome],
    [/^\/explore$/, 'explorePage', renderExplore],
    [/^\/library$/, 'libraryPage', renderLibrary],
    [/^\/publish$/, 'publishPage', renderPublish],
    [/^\/profile$/, 'profilePage', renderProfile],
    [/^\/about$/, 'aboutPage', renderAbout],
    [/^\/create-book$/, 'createBookPage', el => renderBookForm(el)],
    [/^\/edit-book\/([^/]+)$/, 'createBookPage', renderBookForm],
    [/^\/book\/([^/]+)$/, 'bookDetailPage', renderBook],
    [/^\/read\/([^/]+)(?:\/([^/]+))?$/, 'readerPage', renderReader],
    [/^\/chapters\/([^/]+)$/, 'manageChaptersPage', renderChapters],
    [/^\/chapter\/([^/]+)(?:\/([^/]+))?$/, 'addChapterPage', renderChapterForm],
    [/^\/author\/([^/]+)$/, 'authorPage', renderAuthor]
];

async function route() {
    const path = location.hash.slice(1) || '/';
    const found = routes.find(r => r[0].test(path));
    if (!found) return go('/');
    const [regex, pageId, render] = found;
    const mine = ++renderId;
    showLoader(true);
    document.querySelectorAll('.page').forEach(p => { p.classList.remove('active-page'); p.innerHTML = ''; });
    const el = $(pageId);
    el.classList.add('active-page');
    try { await render(el, ...path.match(regex).slice(1)); }
    catch (e) { fail(e, 'تعذر تحميل الصفحة'); }
    if (mine === renderId) showLoader(false);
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
        window.scrollTo(0, 0);
        go(el.dataset.link);
    }
});
$('menuToggle').onclick = openSidebar;
$('closeSidebar').onclick = closeSidebar;
$('sidebarOverlay').onclick = closeSidebar;
$('fabPublish').onclick = () => currentUser ? go('/create-book') : location.href = 'login.html';

function updateSidebar() {
    $('profileNavLink').innerHTML = currentUser
        ? `<div class="nav-link" data-link="/profile"><i class="fas fa-user-circle"></i> ${esc(currentUser.username)}</div>`
        : '<a class="nav-link" href="login.html"><i class="fas fa-sign-in-alt"></i> دخول / حساب جديد</a>';
    $('logoutSidebar').innerHTML = currentUser ? '<div class="nav-link" data-action="logout"><i class="fas fa-sign-out-alt"></i> تسجيل الخروج</div>' : '';
}

async function loadUserData() {
    const uid = currentUser.uid;
    const [user, fav, follows, admin] = await Promise.all([
        db.collection('users').doc(uid).get(),
        db.collection('favorites').doc(uid).get(),
        db.collection('followers').where('followerId', '==', uid).get(),
        db.collection('admins').doc(uid).get()
    ]);
    currentUser.username = user.exists ? user.data().username : (currentUser.displayName || 'عضو');
    userFavorites = fav.exists ? fav.data().books || [] : [];
    userFollowings = follows.docs.map(d => d.data().authorId);
    isAdmin = admin.exists;
}

window.addEventListener('hashchange', route);
auth.onAuthStateChanged(async user => {
    currentUser = user;
    isAdmin = false; userFavorites = []; userFollowings = [];
    try { if (user) await loadUserData(); } catch (e) { fail(e); }
    updateSidebar();
    route();
});
