const express = require('express');
const fs = require('fs').promises; // Csak a modern, aszinkron fájlkezelést használjuk
const path = require('path');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const eventsPath = path.join(__dirname, 'events.json');
const inventoryPath = path.join(__dirname, 'inventory.json');
const subcontractorsPath = path.join(__dirname, 'subcontractors.json');

const app = express();
const PORT = 3000;

app.set('view engine', 'pug');
app.set('views', path.join(__dirname, 'views'));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json()); // ÚJ: Engedélyezi a frontend API kommunikációt (Kapacitás ellenőrzéshez)

const dataPath = path.join(__dirname, 'data.json');
const usersPath = path.join(__dirname, 'users.json');

// --- UNIVERZÁLIS, ASZINKRON ADATKEZELŐ FÜGGVÉNYEK ---
async function readData(filePath) {
    try {
        const rawData = await fs.readFile(filePath, 'utf8');
        return JSON.parse(rawData);
    } catch (error) {
        return []; // Ha nem létezik a fájl, egy üres tömbbel térünk vissza
    }
}

async function writeData(filePath, data) {
    await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
}

// --- ADMIN FELHASZNÁLÓ AUTOMATIKUS LÉTREHOZÁSA (Optimalizálva) ---
async function initAdmin() {
    const users = await readData(usersPath);
    
    if (!users.find(u => u.username === 'admin')) {
        const hashedPassword = await bcrypt.hash('admin', 10);
        users.push({
            id: Date.now().toString(),
            username: 'admin',
            name: 'Adminisztrátor',
            title: 'Rendszergazda',
            passwordHash: hashedPassword
        });
        await writeData(usersPath, users);
        console.log('✅ Alapértelmezett admin felhasználó létrehozva! (admin / admin)');
    }
}
initAdmin(); 



// --- BIZTONSÁGOS SESSION BEÁLLÍTÁS ---
app.use(session({
    secret: 'nagyon_titkos_epitoipari_kulcs_123',
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false } 
}));

// --- AZ ŐR (MIDDLEWARE) ---
function requireLogin(req, res, next) {
    if (req.session.userId) {
        next();
    } else {
        res.redirect('/login');
    }
}

// --- ÉRTESÍTÉSI MOTOR (Minden oldalletöltésnél lefut) ---
app.use(async (req, res, next) => {
    if (req.session && req.session.userId) {
        res.locals.user = req.session; 
        
        const userName = req.session.name;
        const projects = await readData(dataPath);
        const users = await readData(usersPath); // ÚJ: Beolvassuk a felhasználókat
        let events = [];
        try { events = await readData(eventsPath); } catch(e) {}
        
        // Kikeressük az aktuális felhasználót és az eddig elolvasott értesítéseit
        const currentUser = users.find(u => u.username === req.session.username) || {};
        const readNotifs = currentUser.readNotifications || [];

        let notifications = [];
        const todayStr = new Date().toISOString().split('T')[0];
        
        // 1. Feladatok értesítései
        projects.forEach(p => {
            if (p.tasks) {
                p.tasks.forEach(t => {
                    if (t.assignee === userName) {
                        const notifId = `task_${p.id}_${t.id}`; // Egyedi azonosító a feladatnak
                        // Csak akkor mutatjuk, ha még nincs az olvasottak között
                        if (!readNotifs.includes(notifId)) {
                            notifications.push({ 
                                id: notifId,
                                icon: 'bi-kanban', color: 'text-warning',
                                title: `Új feladat: ${t.name}`, 
                                desc: `Projekt: ${p.name}`, 
                                link: `/project/${p.id}` 
                            });
                        }
                    }
                });
            }
        });

        // 2. Események értesítései (Csak a maira vagy a jövőbeliekre figyelmeztetünk)
        events.forEach(e => {
            if ((e.assignee === userName || (e.participants && e.participants.includes(userName))) && e.date >= todayStr) {
                const notifId = `event_${e.id}`; // Egyedi azonosító az eseménynek
                if (!readNotifs.includes(notifId)) {
                    notifications.push({ 
                        id: notifId,
                        icon: 'bi-calendar-event', color: 'text-info',
                        title: `Érintett esemény: ${e.title}`, 
                        desc: `Dátum: ${e.date}`, 
                        link: `/event/${e.id}` 
                    });
                }
            }
        });

        res.locals.notifications = notifications; 

        // 3. Következő esemény (Next Event) kiszámítása
        const tzOffset = (new Date()).getTimezoneOffset() * 60000;
        const localTodayStr = (new Date(Date.now() - tzOffset)).toISOString().split('T')[0];
        
        let upcomingEvents = events.filter(e => 
            (e.assignee === userName || (e.participants && e.participants.includes(userName))) &&
            e.date >= localTodayStr
        );
        upcomingEvents.sort((a, b) => a.date.localeCompare(b.date));
        res.locals.nextEvent = upcomingEvents.length > 0 ? upcomingEvents[0] : null;

        res.locals.allUsers = users; 
    }
    next();
});

// --- ÚTVONALAK ---

app.get('/login', (req, res) => {
    res.render('login', { title: 'Belépés - Projekt Rendszer' });
});

app.post('/login', async (req, res) => {
    const { username, password } = req.body;
    const users = await readData(usersPath);
    const user = users.find(u => u.username === username);

    if (user && await bcrypt.compare(password, user.passwordHash)) {
        req.session.userId = user.id;
        req.session.username = user.username;
        req.session.name = user.name;
        req.session.title = user.title;
        res.redirect('/');
    } else {
        res.render('login', { title: 'Belépés', error: 'Hibás felhasználónév vagy jelszó!' });
    }
});

app.get('/register', (req, res) => {
    res.render('register', { title: 'Regisztráció - Projekt Rendszer' });
});

app.post('/register', async (req, res) => {
    const { username, password, name, title } = req.body;
    const users = await readData(usersPath);

    if (users.find(u => u.username === username)) {
        return res.render('register', { title: 'Regisztráció', error: 'Ez a felhasználónév már foglalt!' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    users.push({
        id: Date.now().toString(),
        username,
        name,
        title,
        passwordHash: hashedPassword
    });

    await writeData(usersPath, users);
    res.redirect('/login');
});

app.get('/logout', (req, res) => {
    req.session.destroy();
    res.redirect('/login');
});

// --- JAVÍTOTT: Értesítés elolvasottnak jelölése (Törlése a listából) ---
app.get('/notifications/read/:id', requireLogin, async (req, res) => {
    const users = await readData(usersPath);
    const userIndex = users.findIndex(u => u.username === req.session.username);
    
    if (userIndex !== -1) {
        if (!users[userIndex].readNotifications) {
            users[userIndex].readNotifications = [];
        }
        if (!users[userIndex].readNotifications.includes(req.params.id)) {
            users[userIndex].readNotifications.push(req.params.id);
            await writeData(usersPath, users);
        }
    }
    
    // Biztonságos visszairányítás a "Too many redirects" elkerülésére
    const referer = req.get('referer');
    if (referer && !referer.includes('/notifications/read')) {
        res.redirect(referer);
    } else {
        res.redirect('/'); // Ha a böngésző belezavarodna, visszadobjuk a főoldalra
    }
});

// Főoldal
// --- ÚJ FŐOLDAL (Dashboard: Listák és kimutatások) ---
app.get('/', requireLogin, async (req, res) => {
    const projects = await readData(dataPath);
    let events = [];
    try { events = await readData(eventsPath); } catch(e) {}
    
    const userName = req.session.name;
    const todayStr = new Date().toISOString().split('T')[0];

    // 1. Következő (jövőbeli) események (személyes)
    let myUpcomingEvents = events.filter(e => 
        (e.assignee === userName || (e.participants && e.participants.includes(userName))) &&
        e.date >= todayStr
    ).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 8); // Csak a következő 8 db

    // 2. Lejárt határidejű feladatok / projektek / események
    let overdueProjects = projects.filter(p => p.deadline && p.deadline < todayStr && p.status !== 'Kész');
    let overdueEvents = events.filter(e => 
        (e.assignee === userName || (e.participants && e.participants.includes(userName))) &&
        e.date < todayStr
    ).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);

    // 3. Kiemelt események (Piros vagy Sárga színű események)
    let highlightedEvents = events.filter(e => 
        (e.assignee === userName || (e.participants && e.participants.includes(userName))) &&
        (e.color === 'bg-danger' || e.color === 'bg-warning text-dark') &&
        e.date >= todayStr
    ).sort((a, b) => a.date.localeCompare(b.date));

    res.render('home', { 
        title: 'Főoldal - Vezérlőpult', 
        myUpcomingEvents, overdueProjects, overdueEvents, highlightedEvents
    });
});

// --- ÚJ: KÜLÖN NAPTÁR OLDAL ---
app.get('/calendar', requireLogin, async (req, res) => {
    const projects = await readData(dataPath);
    let events = [];
    try { events = await readData(eventsPath); } catch(e) {}
    
    let year = req.query.year ? parseInt(req.query.year) : new Date().getFullYear();
    let monthIndex = req.query.month ? parseInt(req.query.month) - 1 : new Date().getMonth();
    
    if (monthIndex < 0) { monthIndex = 11; year--; }
    if (monthIndex > 11) { monthIndex = 0; year++; }

    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    let firstDay = new Date(year, monthIndex, 1).getDay();
    const startBlankDays = firstDay === 0 ? 6 : firstDay - 1; 
    
    const monthStr = (monthIndex + 1).toString().padStart(2, '0');
    const monthHuman = monthIndex + 1;

    res.render('calendar', { 
        title: 'Naptár', projects, events,
        year, monthStr, daysInMonth, startBlankDays, monthHuman,
        showCalendarFab: true // ÚJ: Engedélyezzük a plusz gombot!
    });
});

// Projektek listázása

app.get('/projects', requireLogin, async (req, res) => {
    const projects = await readData(dataPath);
    res.render('index', { 
        title: 'Projektek',
        user: req.session,
        projects: projects
    });
});

// --- NAPTÁR ESEMÉNYEK KEZELÉSE ---

// Új naptár bejegyzés mentése
app.post('/event/add', requireLogin, async (req, res) => {
    // ÚJ: assignee és participants lekérése
    const { title, date, color, assignee, participants } = req.body;
    let events = [];
    try { events = await readData(eventsPath); } catch(e) {}
    
    events.push({
        id: Date.now().toString(),
        title, date, color, assignee, participants
    });
    
    await writeData(eventsPath, events);
    res.redirect(req.get('referer') || '/calendar'); // Vissza az előző oldalra
});

app.get('/event/:id', requireLogin, async (req, res) => {
    const events = await readData(eventsPath);
    const allUsers = await readData(usersPath); // ÚJ!
    const event = events.find(e => e.id === req.params.id);
    if (!event) return res.redirect('/');
    
    res.render('event', { title: 'Esemény Szerkesztése', event, allUsers });
});

app.post('/event/edit/:id', requireLogin, async (req, res) => {
    const { title, date, color, assignee, participants } = req.body;
    let events = await readData(eventsPath);
    const index = events.findIndex(e => e.id === req.params.id);
    
    if(index !== -1) {
        events[index].title = title;
        events[index].date = date;
        events[index].color = color;
        events[index].assignee = assignee;
        events[index].participants = participants;
        await writeData(eventsPath, events);
    }
    res.redirect('/');
});

// Esemény törlése
app.post('/event/delete/:id', requireLogin, async (req, res) => {
    let events = await readData(eventsPath);
    events = events.filter(e => e.id !== req.params.id);
    await writeData(eventsPath, events);
    res.redirect('/');
});

// --- PÉNZÜGY MODUL (Évválasztóval) ---
app.get('/finance', requireLogin, async (req, res) => {
    const projects = await readData(dataPath);
    
    // Alapértelmezett év a jelenlegi, kivéve ha a felhasználó választott mást az URL-ben
    const selectedYear = req.query.year || new Date().getFullYear().toString(); 
    
    // Kigyűjtjük a létező éveket a projektekből, hogy a legördülő menü csak valós éveket mutasson
    const availableYears = [...new Set(projects.filter(p => p.deadline).map(p => p.deadline.substring(0, 4)))].sort((a, b) => b - a);
    
    // Ha a kiválasztott év nincs a listában (pl. teljesen üres az adatbázis), tegyük bele
    if (!availableYears.includes(selectedYear)) availableYears.push(selectedYear);
    
    // Kimutatás: Csak a KIVÁLASZTOTT év projektjei
    const yearProjects = projects.filter(p => p.deadline && p.deadline.startsWith(selectedYear));
    
    res.render('finance', { 
        title: `Pénzügy - ${selectedYear}. Éves Kimutatás`, 
        projects: yearProjects,
        selectedYear,
        availableYears
    });
});

// ==========================================
// --- ÚJ: RAKTÁR ÉS ERŐFORRÁS MODUL ---
// ==========================================

// Raktár oldal betöltése
app.get('/warehouse', requireLogin, async (req, res) => {
    const inventory = await readData(inventoryPath);
    const subcontractors = await readData(subcontractorsPath);
    const projects = await readData(dataPath); // ÚJ: Projektek bekérése
    
    res.render('warehouse', { 
        title: 'Raktár és Alvállalkozók', 
        inventory, subcontractors, projects
    });
});

// Új raktári tétel / gép hozzáadása
app.post('/warehouse/inventory/add', requireLogin, async (req, res) => {
    const { name, category, quantity, unit, location } = req.body;
    const inventory = await readData(inventoryPath);
    
    inventory.push({
        id: Date.now().toString(),
        name, category, 
        quantity: Number(quantity) || 0, 
        unit, location
    });
    
    await writeData(inventoryPath, inventory);
    res.redirect('/warehouse');
});

// Raktári tétel törlése
app.post('/warehouse/inventory/delete/:id', requireLogin, async (req, res) => {
    let inventory = await readData(inventoryPath);
    inventory = inventory.filter(item => item.id !== req.params.id);
    await writeData(inventoryPath, inventory);
    res.redirect('/warehouse');
});

// Új alvállalkozó hozzáadása
app.post('/warehouse/subcontractor/add', requireLogin, async (req, res) => {
    const { name, specialty, contact } = req.body;
    const subcontractors = await readData(subcontractorsPath);
    
    subcontractors.push({
        id: Date.now().toString(),
        name, specialty, contact
    });
    
    await writeData(subcontractorsPath, subcontractors);
    res.redirect('/warehouse');
});

// Alvállalkozó törlése
app.post('/warehouse/subcontractor/delete/:id', requireLogin, async (req, res) => {
    let subcontractors = await readData(subcontractorsPath);
    subcontractors = subcontractors.filter(sub => sub.id !== req.params.id);
    await writeData(subcontractorsPath, subcontractors);
    res.redirect('/warehouse');
});



// --- PROJEKT KEZELÉS (CRUD) ---

app.get('/add', requireLogin, (req, res) => {
    res.render('add', { title: 'Új Projekt', user: req.session });
});

app.post('/add', requireLogin, async (req, res) => {
    const { name, location, budget, deadline, status } = req.body;
    if (!name || !location) return res.status(400).send('Hiányzó adatok!');

    const projects = await readData(dataPath);
    const nextId = projects.length > 0 ? Math.max(...projects.map(p => p.id)) + 1 : 1;
    
    projects.push({
        id: nextId,
        name,
        location,
        budget: Number(budget) || 0,
        deadline,
        status,
        tasks: [],
        comments: []
    });
    
    await writeData(dataPath, projects);
    res.redirect('/projects');
});

app.post('/delete/:id', requireLogin, async (req, res) => {
    const projectId = parseInt(req.params.id); // Védjük le számmá alakítással
    let projects = await readData(dataPath);
    
    projects = projects.filter(p => p.id !== projectId);
    
    await writeData(dataPath, projects);
    res.redirect('/projects');
});

app.get('/project/:id', requireLogin, async (req, res) => {
    const projectId = parseInt(req.params.id);
    const projects = await readData(dataPath);
    const users = await readData(usersPath);
    
    const project = projects.find(p => p.id === projectId);
    
    if (!project) return res.status(404).send('A projekt nem található!');

    res.render('project', {
        title: `${project.name} - Részletek`,
        user: req.session,
        project: project,
        allUsers: users
    });
});

app.post('/project/:id/task', requireLogin, async (req, res) => {
    const projectId = parseInt(req.params.id);
    const { taskName, assignee } = req.body;
    
    const projects = await readData(dataPath);
    const projectIndex = projects.findIndex(p => p.id === projectId);
    
    if (projectIndex !== -1) {
        if (!projects[projectIndex].tasks) projects[projectIndex].tasks = [];
        
        projects[projectIndex].tasks.push({
            id: Date.now().toString(),
            name: taskName,
            assignee: assignee,
            status: 'Folyamatban'
        });
        await writeData(dataPath, projects);
    }
    res.redirect(`/project/${projectId}`);
});

app.post('/project/:projectId/task/:taskId/delete', requireLogin, async (req, res) => {
    const projectId = parseInt(req.params.projectId);
    const taskId = req.params.taskId;
    
    let projects = await readData(dataPath);
    const projectIndex = projects.findIndex(p => p.id === projectId);
    
    if (projectIndex !== -1 && projects[projectIndex].tasks) {
        // Kiszűrjük (töröljük) azt a feladatot, aminek az ID-ja megegyezik a törlendővel
        projects[projectIndex].tasks = projects[projectIndex].tasks.filter(t => t.id !== taskId);
        await writeData(dataPath, projects);
    }
    res.redirect(`/project/${projectId}`);
});

app.post('/project/:id/comment', requireLogin, async (req, res) => {
    const projectId = parseInt(req.params.id);
    const { commentText } = req.body;
    
    const projects = await readData(dataPath);
    const projectIndex = projects.findIndex(p => p.id === projectId);
    
    if (projectIndex !== -1) {
        if (!projects[projectIndex].comments) projects[projectIndex].comments = [];
        
        const now = new Date();
        const dateString = now.toLocaleDateString('hu-HU') + ' ' + now.toLocaleTimeString('hu-HU', {hour: '2-digit', minute:'2-digit'});

        projects[projectIndex].comments.push({
            id: Date.now().toString(),
            author: req.session.name,
            text: commentText,
            date: dateString
        });
        await writeData(dataPath, projects);
    }
    res.redirect(`/project/${projectId}`);
});

app.listen(PORT, () => {
    console.log(`A szerver fut: http://localhost:${PORT}`);
});

// ==========================================
// --- ÚJ: IDŐPONTFOGLALÓ ÉS MEGBESZÉLÉSEK ---
// ==========================================

// Foglaló oldal betöltése
app.get('/appointments', requireLogin, async (req, res) => {
    const users = await readData(usersPath);
    const subcontractors = await readData(subcontractorsPath);
    
    res.render('appointments', { 
        title: 'Időpontfoglaló és Naptár', 
        users, subcontractors 
    });
});

// Új megbeszélés mentése
app.post('/appointments/add', requireLogin, async (req, res) => {
    const { title, date, startTime, endTime, participants, externalContacts } = req.body;
    let events = await readData(eventsPath);

    // A participants (belső kollégák) lehet egy tömb, vagy egyetlen string, alakítsuk egységessé:
    let parts = [];
    if (Array.isArray(participants)) parts = participants;
    else if (participants) parts = [participants];

    // Összefűzzük a belső és külső résztvevőket egyetlen szöveggé (így könnyebb kiírni és az értesítő is megtalálja őket)
    let allParticipants = parts.join(', ');
    if (externalContacts) {
        allParticipants += (allParticipants ? ', ' : '') + externalContacts;
    }

    events.push({
        id: Date.now().toString(),
        title: `🤝 ${title}`, // Kézfogás ikon jelzi, hogy ez megbeszélés
        date,
        startTime,
        endTime,
        color: 'bg-success', // Zöld szín a naptárban
        assignee: req.session.name, // Aki létrehozta (szervező)
        participants: allParticipants,
        type: 'meeting'
    });
    
    await writeData(eventsPath, events);
    res.redirect('/appointments');
});

// --- API: Szabad idősávok keresése (Ezt hívja meg a frontend gombja) ---
app.post('/api/free-slots', requireLogin, async (req, res) => {
    const { date, participants } = req.body;
    let events = await readData(eventsPath);

    // Csak az adott nap eseményeit nézzük
    const dayEvents = events.filter(e => e.date === date);
    const bookedSlots = [];

    dayEvents.forEach(e => {
        let involves = false;
        // Megnézzük, hogy az eseményben szerepel-e bármelyik kiválasztott résztvevő
        if (participants && participants.length > 0) {
            participants.forEach(p => {
                if ((e.assignee && e.assignee.includes(p)) || (e.participants && e.participants.includes(p))) {
                    involves = true;
                }
            });
        }
        
        // Ha valaki érintett, berakjuk a foglalt sávok közé
        if (involves) {
            bookedSlots.push({
                start: e.startTime || 'Egész nap',
                end: e.endTime || '',
                title: e.title
            });
        }
    });

    res.json({ bookedSlots }); // Visszaküldjük az eredményt a weblapnak
});