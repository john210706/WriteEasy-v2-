/**
 * WriteEasy — App Logic (v2.0)
 * ==============================
 * Two modes:
 *   1. FREE WRITE — Child writes any letter, ML identifies it + confidence
 *   2. PRACTICE   — Child picks a letter, writes it, ML confirms if it matches
 *
 * Features: ML simulation, confidence scoring, gamification,
 * voice feedback, BLE sensor integration, progress tracking.
 */

// ============================================================
// STATE
// ============================================================
const APP_STATE = {
    currentScreen: 'welcome',
    currentMode: 'free',      // 'free' or 'practice'
    currentLetter: null,       // only used in practice mode
    wifiConnected: false,
    soundEnabled: true,
    profiles: loadProfiles(),
    activeProfileId: loadActiveProfileId(),
    progress: {},
    tfliteModel: null,         // loaded ML model
};

// Select the saved child before any screen renders. Progress is kept on the
// profile object so switching children cannot mix their achievements.
APP_STATE.activeProfileId = ensureActiveProfile(APP_STATE.profiles, APP_STATE.activeProfileId);
APP_STATE.progress = getActiveProfile().progress;

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const TRAINED_LETTERS = ['A', 'C', 'K', 'U', 'X'];

// --- Multi-Model Registry ---
const MODEL_REGISTRY = {
    default: {
        file: 'writeeasy_cnn_lstm_5.tflite',
        letters: ['A', 'C', 'K', 'U', 'X'],
        loaded: false,
    },
    // Add future model groups here, e.g.:
    // group2: { file: 'writeeasy_group2.tflite', letters: ['B','D','E','G','H'], loaded: false },
};
let activeModelGroup = 'default';

function isLetterSupported(letter) {
    return Object.values(MODEL_REGISTRY).some(g => g.letters.includes(letter));
}

function getModelGroupForLetter(letter) {
    for (const [key, group] of Object.entries(MODEL_REGISTRY)) {
        if (group.letters.includes(letter)) return key;
    }
    return null;
}

// --- Letter Drawing Paths for Animation ---
const LETTER_PATHS = {
    'A': [[[50, 20], [20, 80]], [[50, 20], [80, 80]], [[35, 55], [65, 55]]],
    'B': [[[25, 20], [25, 80]], [[25, 20], [70, 20], [70, 45], [25, 45]], [[25, 45], [75, 45], [75, 80], [25, 80]]],
    'C': [[[80, 25], [50, 20], [20, 50], [50, 80], [80, 75]]],
    'D': [[[25, 20], [25, 80]], [[25, 20], [75, 30], [75, 70], [25, 80]]],
    'E': [[[25, 20], [25, 80]], [[25, 20], [75, 20]], [[25, 50], [65, 50]], [[25, 80], [75, 80]]],
    'F': [[[25, 20], [25, 80]], [[25, 20], [75, 20]], [[25, 50], [65, 50]]],
    'G': [[[80, 25], [50, 20], [20, 50], [50, 80], [80, 55], [55, 55]]],
    'H': [[[25, 20], [25, 80]], [[75, 20], [75, 80]], [[25, 50], [75, 50]]],
    'I': [[[50, 20], [50, 80]], [[30, 20], [70, 20]], [[30, 80], [70, 80]]],
    'J': [[[40, 20], [70, 20]], [[55, 20], [55, 70], [30, 80], [20, 70]]],
    'K': [[[25, 20], [25, 80]], [[75, 20], [25, 50]], [[25, 50], [75, 80]]],
    'L': [[[25, 20], [25, 80]], [[25, 80], [75, 80]]],
    'M': [[[20, 80], [20, 20], [50, 50], [80, 20], [80, 80]]],
    'N': [[[20, 80], [20, 20], [80, 80], [80, 20]]],
    'O': [[[50, 20], [20, 50], [50, 80], [80, 50], [50, 20]]],
    'P': [[[25, 20], [25, 80]], [[25, 20], [75, 20], [75, 50], [25, 50]]],
    'Q': [[[50, 20], [20, 50], [50, 80], [80, 50], [50, 20]], [[60, 65], [80, 85]]],
    'R': [[[25, 20], [25, 80]], [[25, 20], [75, 20], [75, 50], [25, 50]], [[25, 50], [75, 80]]],
    'S': [[[80, 25], [50, 20], [20, 40], [50, 55], [80, 70], [50, 85], [20, 80]]],
    'T': [[[50, 20], [50, 80]], [[20, 20], [80, 20]]],
    'U': [[[25, 20], [25, 70], [50, 85], [75, 70], [75, 20]]],
    'V': [[[20, 20], [50, 80], [80, 20]]],
    'W': [[[20, 20], [35, 80], [50, 40], [65, 80], [80, 20]]],
    'X': [[[25, 20], [75, 80]], [[75, 20], [25, 80]]],
    'Y': [[[20, 20], [50, 50]], [[80, 20], [50, 50], [50, 80]]],
    'Z': [[[25, 20], [75, 20], [25, 80], [75, 80]]]
};

const ENCOURAGEMENTS_HIGH = [
    "Amazing job! You're a superstar! ⭐",
    "Wow, that's incredible! Keep going!",
    "Fantastic writing! You nailed it!",
    "You're a writing champion!",
    "Brilliant! That looks perfect!",
];

const ENCOURAGEMENTS_MEDIUM = [
    "Great effort! Getting really good!",
    "Nice work! Keep practicing!",
    "You're improving so fast!",
    "Good job! Almost perfect!",
    "Well done! So close to mastery!",
];

const ENCOURAGEMENTS_LOW = [
    "Good try! Let's keep practicing!",
    "You're learning! One more time!",
    "Nice try! You'll get it next time!",
    "Keep going, you're doing great!",
    "Almost there! Let's try again!",
];

const ACHIEVEMENTS = [
    { id: 'first_letter', icon: '🎯', title: 'First Letter!', desc: 'Get your first letter recognized', check: (p) => getTotalStars(p) > 0 },
    { id: 'five_stars', icon: '🌟', title: 'Star Collector', desc: 'Earn 5 stars', check: (p) => getTotalStars(p) >= 5 },
    { id: 'ten_stars', icon: '💫', title: 'Star Master', desc: 'Earn 10 stars', check: (p) => getTotalStars(p) >= 10 },
    { id: 'five_letters', icon: '📝', title: 'Letter Explorer', desc: 'Write 5 different letters', check: (p) => getLettersPracticed(p) >= 5 },
    { id: 'ten_letters', icon: '📚', title: 'Letter Champion', desc: 'Write 10 different letters', check: (p) => getLettersPracticed(p) >= 10 },
    { id: 'all_letters', icon: '👑', title: 'Alphabet King', desc: 'Write all 26 letters', check: (p) => getLettersPracticed(p) >= 26 },
    { id: 'mastered_one', icon: '🏅', title: 'First Mastery', desc: 'Master your first letter (3 stars)', check: (p) => getMasteredCount(p) >= 1 },
    { id: 'mastered_five', icon: '🏆', title: 'Writing Pro', desc: 'Master 5 letters', check: (p) => getMasteredCount(p) >= 5 },
];


// ============================================================
// PROGRESS PERSISTENCE
// ============================================================
function loadProfiles() {
    try {
        const saved = localStorage.getItem('writeeasy_profiles');
        if (saved) {
            const profiles = JSON.parse(saved);
            if (Array.isArray(profiles) && profiles.length) return profiles;
        }

        // Migrate the original single-user progress store into a profile.
        const legacy = localStorage.getItem('writeeasy_progress');
        return [{
            id: `profile_${Date.now()}`,
            name: 'My Profile',
            grade: '',
            avatar: '🙂',
            createdAt: new Date().toISOString(),
            progress: legacy ? JSON.parse(legacy) : {},
            history: []
        }];
    } catch {
        return [{
            id: `profile_${Date.now()}`,
            name: 'My Profile',
            grade: '',
            avatar: '🙂',
            createdAt: new Date().toISOString(),
            progress: {},
            history: []
        }];
    }
}

function loadActiveProfileId() {
    try { return localStorage.getItem('writeeasy_active_profile'); } catch { return null; }
}

function ensureActiveProfile(profiles, requestedId) {
    if (!profiles.length) return null;
    return profiles.some(p => p.id === requestedId) ? requestedId : profiles[0].id;
}

function getActiveProfile() {
    return APP_STATE.profiles.find(p => p.id === APP_STATE.activeProfileId) || APP_STATE.profiles[0];
}

function saveProfiles() {
    try {
        localStorage.setItem('writeeasy_profiles', JSON.stringify(APP_STATE.profiles));
        localStorage.setItem('writeeasy_active_profile', APP_STATE.activeProfileId);
    } catch {
        showToast('Your browser could not save this change.');
    }
}

function loadProgress() {
    try {
        const saved = localStorage.getItem('writeeasy_progress');
        return saved ? JSON.parse(saved) : {};
    } catch {
        return {};
    }
}

function saveProgress() {
    try {
        const profile = getActiveProfile();
        if (profile) profile.progress = APP_STATE.progress;
        saveProfiles();
        localStorage.setItem('writeeasy_progress', JSON.stringify(APP_STATE.progress));
    } catch {
        // localStorage not available
    }
}

function getPracticeHistory() {
    return getActiveProfile()?.history || [];
}

function savePracticeSession(session) {
    const profile = getActiveProfile();
    if (!profile) return;
    profile.history = [session, ...(profile.history || [])].slice(0, 100);
    saveProfiles();
}

function selectProfile(profileId) {
    const profile = APP_STATE.profiles.find(p => p.id === profileId);
    if (!profile) return;
    APP_STATE.activeProfileId = profileId;
    APP_STATE.progress = profile.progress || {};
    profile.history = profile.history || [];
    saveProfiles();
    updateProfileUI();
    updateStarCounters();
    renderProgressGrid();
    showToast(`Now learning with ${profile.name}!`);
    navigateTo('home');
}

function createProfile(event) {
    event.preventDefault();
    const nameInput = document.getElementById('profile-name-input');
    const gradeInput = document.getElementById('profile-grade-input');
    const avatar = document.querySelector('.avatar-choice.selected')?.dataset.avatar || '🙂';
    const name = nameInput.value.trim();
    if (!name) return;

    const profile = {
        id: `profile_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name,
        grade: gradeInput.value.trim(),
        avatar,
        createdAt: new Date().toISOString(),
        progress: {},
        history: []
    };
    APP_STATE.profiles.push(profile);
    APP_STATE.activeProfileId = profile.id;
    APP_STATE.progress = profile.progress;
    saveProfiles();
    event.target.reset();
    document.querySelectorAll('.avatar-choice').forEach((button, index) => button.classList.toggle('selected', index === 0));
    renderProfiles();
    updateProfileUI();
    showToast(`${name}'s profile is ready!`);
}

function renderProfiles() {
    const list = document.getElementById('profiles-list');
    if (!list) return;
    list.innerHTML = APP_STATE.profiles.map(profile => {
        const active = profile.id === APP_STATE.activeProfileId;
        const sessions = (profile.history || []).length;
        return `<button class="profile-card ${active ? 'active' : ''}" onclick="selectProfile('${profile.id}')">
            <span class="profile-avatar">${escapeHTML(profile.avatar || '🙂')}</span>
            <span class="profile-card-info"><strong>${escapeHTML(profile.name)}</strong><small>${escapeHTML(profile.grade || 'Ready to learn')} · ${sessions} session${sessions === 1 ? '' : 's'}</small></span>
            <span class="profile-check">${active ? '✓' : '›'}</span>
        </button>`;
    }).join('');
}

function updateProfileUI() {
    const profile = getActiveProfile();
    if (!profile) return;
    const name = document.getElementById('active-profile-name');
    const avatar = document.getElementById('active-profile-avatar');
    if (name) name.textContent = profile.name;
    if (avatar) avatar.textContent = profile.avatar || '🙂';
    const progressCard = document.getElementById('progress-profile-card');
    if (progressCard) progressCard.innerHTML = `<span class="profile-avatar small">${escapeHTML(profile.avatar || '🙂')}</span><span><strong>${escapeHTML(profile.name)}'s learning journey</strong><small>${profile.grade ? escapeHTML(profile.grade) : 'Keep practicing a little every day!'}</small></span>`;
}

function escapeHTML(value) {
    return String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}

function setupProfilePicker() {
    document.querySelectorAll('.avatar-choice').forEach(button => {
        button.addEventListener('click', () => {
            document.querySelectorAll('.avatar-choice').forEach(item => item.classList.remove('selected'));
            button.classList.add('selected');
        });
    });
}

function getTotalStars(progress = APP_STATE.progress) {
    return Object.values(progress).reduce((sum, val) => sum + (val.stars || 0), 0);
}

function getLettersPracticed(progress = APP_STATE.progress) {
    return Object.keys(progress).length;
}

function getMasteredCount(progress = APP_STATE.progress) {
    return Object.values(progress).filter(v => v.stars >= 3).length;
}


// ============================================================
// MODE TOGGLE
// ============================================================
function setMode(mode) {
    APP_STATE.currentMode = mode;

    // Update toggle buttons
    document.getElementById('mode-free').classList.toggle('active', mode === 'free');
    document.getElementById('mode-practice').classList.toggle('active', mode === 'practice');

    // Toggle sections
    const freeSection = document.getElementById('free-write-section');
    const practiceSection = document.getElementById('practice-section');

    if (freeSection) freeSection.classList.toggle('hidden', mode !== 'free');
    if (practiceSection) practiceSection.classList.toggle('hidden', mode !== 'practice');

    if (mode === 'practice') {
        renderLetterGrid();
    }
}


// ============================================================
// NAVIGATION
// ============================================================
function navigateTo(screen, data = {}) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));

    const targetEl = document.getElementById(`${screen}-screen`);
    if (targetEl) {
        targetEl.classList.add('active');
        APP_STATE.currentScreen = screen;
    }

    updateNavHighlights(screen);

    switch (screen) {
        case 'home':
            setMode(APP_STATE.currentMode);
            renderProgressGrid();
            updateStarCounters();
            break;
        case 'practice':
            setupPracticeScreen(data.letter);
            break;
        case 'result':
            setupResultScreen(data);
            break;
        case 'progress':
            updateProgressScreen();
            updateStarCounters();
            break;
        case 'profiles':
            renderProfiles();
            updateProfileUI();
            break;
        case 'settings':
            updateSettingsScreen();
            updateStarCounters();
            break;
    }
}

function updateNavHighlights(screen) {
    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.remove('active');
    });
    const navMap = { 'home': 'nav-home', 'progress': 'nav-progress', 'settings': 'nav-settings' };
    if (navMap[screen]) {
        document.querySelectorAll(`[id^="${navMap[screen]}"]`).forEach(el => el.classList.add('active'));
    }
}

function updateStarCounters() {
    const totalStars = getTotalStars();
    document.querySelectorAll('#star-count, #practice-star-count, #progress-star-count, #settings-star-count, #stat-total-stars').forEach(el => {
        if (el) el.textContent = totalStars;
    });
}


// ============================================================
// LETTER GRIDS
// ============================================================
function renderLetterGrid() {
    const grid = document.getElementById('letter-grid');
    if (!grid) return;

    grid.innerHTML = LETTERS.map((letter, idx) => {
        const progress = APP_STATE.progress[letter] || {};
        const stars = progress.stars || 0;
        const supported = isLetterSupported(letter);
        const statusClass = stars >= 3 ? 'mastered' : stars > 0 ? 'in-progress' : '';
        const supportClass = supported ? 'ai-ready' : 'standard';
        const starDisplay = stars > 0 ? '⭐'.repeat(Math.min(stars, 3)) : '';
        const badge = supported ? '<span class="ai-badge">AI</span>' : '';
        const clickAction = `startPractice('${letter}')`;

        return `
            <div class="letter-card ${statusClass} ${supportClass}" onclick="${clickAction}" id="card-${letter}" style="animation-delay: ${idx * 0.03}s">
                <span class="letter">${letter}</span>
                <span class="letter-stars">${starDisplay}</span>
                ${badge}
            </div>
        `;
    }).join('');
}

function renderProgressGrid() {
    const grid = document.getElementById('letter-progress-grid');
    if (!grid) return;

    grid.innerHTML = LETTERS.map((letter, idx) => {
        const progress = APP_STATE.progress[letter] || {};
        const stars = progress.stars || 0;
        const supported = isLetterSupported(letter);
        const statusClass = stars >= 3 ? 'mastered' : stars > 0 ? 'in-progress' : '';
        const supportClass = supported ? 'ai-ready' : 'standard';
        const starDisplay = stars > 0 ? '⭐'.repeat(Math.min(stars, 3)) : '';

        return `
            <div class="letter-card-mini ${statusClass} ${supportClass}" id="progress-card-${letter}" style="animation-delay: ${idx * 0.02}s">
                <span class="letter">${letter}</span>
                <span class="letter-stars">${starDisplay}</span>
            </div>
        `;
    }).join('');
}


// ============================================================
// FREE WRITE & PRACTICE
// ============================================================
function startFreeWrite() {
    APP_STATE.currentLetter = null;
    APP_STATE.currentMode = 'free';
    navigateTo('practice', { letter: null });
}

async function startPractice(letter) {
    APP_STATE.currentLetter = letter;
    APP_STATE.currentMode = 'practice';

    // Multi-model: load the correct model for this letter
    const group = getModelGroupForLetter(letter);
    if (group && group !== activeModelGroup) {
        await loadModelGroup(group);
    }
    navigateTo('practice', { letter });
}

function setupPracticeScreen(letter) {
    const headerTarget = document.getElementById('practice-header-target');
    const headerFree = document.getElementById('practice-header-free');

    if (letter && APP_STATE.currentMode === 'practice') {
        // PRACTICE MODE — show the target letter
        APP_STATE.currentLetter = letter;
        headerTarget.style.display = '';
        headerFree.style.display = 'none';
        document.getElementById('practice-letter').textContent = letter;
        document.getElementById('practice-title').textContent = `Practice: ${letter}`;
        document.getElementById('practice-instruction-target').textContent =
            `Write the letter "${letter}" with your pen! ✏️`;
        speak(`Let's practice the letter ${letter}!`);
    } else {
        // FREE WRITE MODE — no target, just write
        APP_STATE.currentLetter = null;
        headerTarget.style.display = 'none';
        headerFree.style.display = '';
        document.getElementById('practice-title').textContent = 'Free Write';
        speak("Write any letter you like!");
    }

    initCanvas();

    // Trigger drawing animation for the letter if in practice mode
    if (letter && APP_STATE.currentMode === 'practice') {
        setTimeout(() => {
            playLetterAnimation(letter);
        }, 800);
    }


    // Start WiFi recording if sensor is connected
    if (APP_STATE.wifiConnected && typeof startRecording === 'function') {
        startRecording();
        console.log('🔴 WiFi recording started');
    }
}


// --- Drawing Animation Logic ---
let animationFrameId = null;

function playLetterAnimation(letter) {
    if (!LETTER_PATHS[letter] || !canvas || !ctx) return;

    cancelAnimationFrame(animationFrameId);
    clearCanvas();

    const paths = LETTER_PATHS[letter];
    let strokeIdx = 0;
    let pointIdx = 0;
    let progress = 0;

    const rect = canvas.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;

    function animate() {
        if (strokeIdx >= paths.length) {
            animationFrameId = null;
            return;
        }

        const stroke = paths[strokeIdx];
        if (pointIdx >= stroke.length - 1) {
            strokeIdx++;
            pointIdx = 0;
            progress = 0;
            setTimeout(() => {
                animationFrameId = requestAnimationFrame(animate);
            }, 300);
            return;
        }

        const p1 = stroke[pointIdx];
        const p2 = stroke[pointIdx + 1];

        // Draw the animating stroke segments
        ctx.beginPath();
        const startX = p1[0] * w / 100;
        const startY = p1[1] * h / 100;
        const endX = p2[0] * w / 100;
        const endY = p2[1] * h / 100;

        // Draw a small portion of the current segment
        const subX = startX + (endX - startX) * progress;
        const subY = startY + (endY - startY) * progress;

        ctx.moveTo(startX, startY);
        ctx.lineTo(subX, subY);

        ctx.strokeStyle = 'rgba(108, 99, 255, 0.4)';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();

        progress += 0.15; // Speed of animation

        if (progress >= 1) {
            progress = 0;
            pointIdx++;
        }

        animationFrameId = requestAnimationFrame(animate);
    }

    animationFrameId = requestAnimationFrame(animate);
}


// --- Canvas Drawing ---
let canvas, ctx;
let isDrawing = false;
let lastX = 0, lastY = 0;
let strokeData = [];

function initCanvas() {
    canvas = document.getElementById('writing-canvas');
    if (!canvas) return;

    ctx = canvas.getContext('2d');

    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * 2;
    canvas.height = rect.height * 2;
    ctx.scale(2, 2);

    clearCanvas();

    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointerleave', onPointerUp);

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerUp);

    strokeData = [];
}

function onPointerDown(e) {
    e.preventDefault();

    // Stop animation if it's running
    if (animationFrameId) {
        cancelAnimationFrame(animationFrameId);
        animationFrameId = null;
    }

    isDrawing = true;
    const rect = canvas.getBoundingClientRect();
    lastX = e.clientX - rect.left;
    lastY = e.clientY - rect.top;
    strokeData.push({ x: lastX, y: lastY, t: Date.now(), type: 'start' });
}

function onPointerMove(e) {
    if (!isDrawing) return;
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    // Ink glow trail effect
    ctx.shadowColor = '#6C63FF';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    ctx.lineTo(x, y);
    ctx.strokeStyle = '#6C63FF';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.shadowBlur = 0;

    strokeData.push({ x, y, t: Date.now(), type: 'move' });
    lastX = x;
    lastY = y;
}

function onPointerUp(e) {
    if (!isDrawing) return;
    isDrawing = false;
    strokeData.push({ x: lastX, y: lastY, t: Date.now(), type: 'end' });
}

function clearCanvas() {
    if (!canvas || !ctx) return;
    const rect = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);

    ctx.fillStyle = '#FAFBFF';
    ctx.fillRect(0, 0, rect.width, rect.height);

    // Dashed midline guide
    ctx.strokeStyle = 'rgba(108, 99, 255, 0.06)';
    ctx.lineWidth = 1;
    const midY = rect.height / 2;
    ctx.beginPath();
    ctx.setLineDash([5, 5]);
    ctx.moveTo(0, midY);
    ctx.lineTo(rect.width, midY);
    ctx.stroke();
    ctx.setLineDash([]);

    strokeData = [];
}


// ============================================================
// MULTI-MODEL LOADER
// ============================================================
async function loadModelGroup(groupKey) {
    console.log("Model loading disabled — using Flask backend");
}


// ============================================================
// MOTION DOT (Real-time Gyroscope Feedback)
// ============================================================
let motionDotX = 50, motionDotY = 50;

function updateMotionDot(gx, gy) {
    const dot = document.getElementById('motion-dot');
    if (!dot) return;

    // Map gyroscope to smooth position (damped)
    motionDotX = Math.max(5, Math.min(95, motionDotX + gy * 0.002));
    motionDotY = Math.max(5, Math.min(95, motionDotY + gx * 0.002));

    dot.style.left = `${motionDotX}%`;
    dot.style.top = `${motionDotY}%`;
    dot.style.opacity = '1';
}

// ============================================================
// THINKING BRAIN ANIMATION
// ============================================================
function showThinkingOverlay() {
    let overlay = document.getElementById('thinking-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'thinking-overlay';
        overlay.className = 'thinking-overlay';
        overlay.innerHTML = `
            <div class="thinking-content">
                <div class="thinking-brain">🧠</div>
                <div class="thinking-particles">
                    <span class="thinking-particle" style="--i:0">✨</span>
                    <span class="thinking-particle" style="--i:1">💫</span>
                    <span class="thinking-particle" style="--i:2">⚡</span>
                    <span class="thinking-particle" style="--i:3">🌟</span>
                </div>
                <p class="thinking-text">Analyzing your writing...</p>
            </div>
        `;
        document.getElementById('app').appendChild(overlay);
    }
    overlay.classList.add('active');
}

function hideThinkingOverlay() {
    const overlay = document.getElementById('thinking-overlay');
    if (overlay) overlay.classList.remove('active');
}


// ============================================================
// PARTICLE BURST (Success Effect)
// ============================================================
function launchParticleBurst() {
    const container = document.getElementById('confetti-container');
    if (!container) return;
    container.innerHTML = '';

    const emojis = ['⭐', '✨', '🌟', '💫', '🎉', '🎊', '🔥', '💖'];
    const colors = ['#6C63FF', '#FF6B9D', '#FFD93D', '#6BCB77', '#4D96FF', '#FF8C42', '#C77DFF'];

    for (let i = 0; i < 60; i++) {
        const piece = document.createElement('div');
        piece.className = 'confetti-piece particle-burst';
        piece.style.left = '50%';
        piece.style.top = '40%';

        if (Math.random() > 0.6) {
            piece.textContent = emojis[Math.floor(Math.random() * emojis.length)];
            piece.style.fontSize = `${12 + Math.random() * 16}px`;
            piece.style.background = 'none';
        } else {
            piece.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
            piece.style.width = `${4 + Math.random() * 8}px`;
            piece.style.height = `${4 + Math.random() * 8}px`;
            piece.style.borderRadius = Math.random() > 0.5 ? '50%' : '2px';
        }

        // Random direction
        const angle = Math.random() * Math.PI * 2;
        const distance = 100 + Math.random() * 200;
        piece.style.setProperty('--burst-x', `${Math.cos(angle) * distance}px`);
        piece.style.setProperty('--burst-y', `${Math.sin(angle) * distance}px`);
        piece.style.animationDelay = `${Math.random() * 0.3}s`;
        piece.style.animationDuration = `${0.8 + Math.random() * 1}s`;

        container.appendChild(piece);
    }
    setTimeout(() => { container.innerHTML = ''; }, 3000);
}


// ============================================================
// ML PREDICTION (TensorFlow.js Layers Model)
// ============================================================

/**
 * Initialize and load the converted TFJS Layers model
 * (no WASM / dlopen issues).
 */
async function initMLModel() {
    console.log("Using Flask backend model instead of TensorFlow");
}

// Load model 1 second after page ready
//setTimeout(initMLModel, 1000);

/**
 * Full preprocessing pipeline — matches Python preprocess.py exactly.
 * Steps: 1) Remove stationary segments  2) Normalize  3) Resample to 200
 */
function prepareSequence(sensorReadings) {
    const SEQUENCE_LENGTH = 200;
    const NUM_FEATURES = 7;
    const ACCEL_SCALE = 16.0;
    const GYRO_SCALE = 2000.0;
    const PRESSURE_THRESHOLD = 0.1;
    const MOTION_ENERGY_THRESHOLD = 0.05;

    if (!sensorReadings || sensorReadings.length === 0) {
        return new Array(SEQUENCE_LENGTH * NUM_FEATURES).fill(0);
    }

    // --- Step 1: Remove stationary segments ---
    let active = sensorReadings.filter(r => {
        const pressure = r.pressure || 0;
        const ax = r.ax || 0, ay = r.ay || 0, az = r.az || 1;
        const motionEnergy = Math.sqrt(ax * ax + ay * ay + (az - 1.0) * (az - 1.0));
        return pressure > PRESSURE_THRESHOLD || motionEnergy > MOTION_ENERGY_THRESHOLD;
    });

    // If too much was removed, use original
    if (active.length < 5) active = sensorReadings;

    // --- Step 2: Normalize ---
    const normalized = active.map(r => ({
        ax: (r.ax || 0) / ACCEL_SCALE,
        ay: (r.ay || 0) / ACCEL_SCALE,
        az: (r.az || 1) / ACCEL_SCALE,
        gx: (r.gx || 0) / GYRO_SCALE,
        gy: (r.gy || 0) / GYRO_SCALE,
        gz: (r.gz || 0) / GYRO_SCALE,
        pressure: Math.min(1, Math.max(0, r.pressure || 0)),
    }));

    // --- Step 3: Resample to SEQUENCE_LENGTH via linear interpolation ---
    const origLen = normalized.length;
    let processed = [];

    if (origLen < 2) {
        // Pad with zeros
        for (let i = 0; i < SEQUENCE_LENGTH; i++) {
            const src = normalized[0] || { ax: 0, ay: 0, az: 0, gx: 0, gy: 0, gz: 0, pressure: 0 };
            processed.push(src.ax, src.ay, src.az, src.gx, src.gy, src.gz, src.pressure);
        }
        return processed;
    }

    const features = ['ax', 'ay', 'az', 'gx', 'gy', 'gz', 'pressure'];
    // Build per-feature arrays
    const channels = features.map(f => normalized.map(r => r[f]));

    // Linear interpolation for each feature channel
    for (let i = 0; i < SEQUENCE_LENGTH; i++) {
        const t = i / (SEQUENCE_LENGTH - 1);       // 0..1
        const srcPos = t * (origLen - 1);           // position in original
        const lo = Math.floor(srcPos);
        const hi = Math.min(lo + 1, origLen - 1);
        const frac = srcPos - lo;

        for (let ch = 0; ch < NUM_FEATURES; ch++) {
            processed.push(channels[ch][lo] * (1 - frac) + channels[ch][hi] * frac);
        }
    }

    return processed;
}

/**
 * Run ML prediction.
 * Returns: { predictedLetter, confidence, topPredictions: [{letter, confidence}] }
 */
async function runMLPrediction(sensorData, canvasStrokeData) {
    let finalData = sensorData;

    // Fallback to canvas if no ESP32 data exists
    if ((!finalData || finalData.length < 10) && canvasStrokeData && canvasStrokeData.length > 5) {
        finalData = synthesizeSensorDataFromCanvas(canvasStrokeData);
    }

    if (!finalData || finalData.length < 10) {
        showToast("Write something first! ✏️");
        return null;
    }

    try {
        // In local development the Flask API runs on port 5050. In production,
        // config.js points to the separately deployed Flask API service.
        const configuredApi = (window.WRITEEASY_API_URL || '').replace(/\/$/, '');
        const localApi = `${window.location.protocol}//${window.location.hostname}:5050`;
        const predictionEndpoint = `${configuredApi || localApi}/predict`;
        const response = await fetch(predictionEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(finalData)
        });

        if (!response.ok) throw new Error("Server Error");
        const result = await response.json();

        return {
            predictedLetter: result.letter,
            confidence: result.confidence,
            topPredictions: [{ letter: result.letter, confidence: result.confidence }]
        };

    } catch (err) {
        console.error("AI Server Error:", err);
        showToast("AI server not running 🧠");
        return null;
    }
}

/**
 * Converts canvas pixel strokes into synthetic sensor data (accel/gyro/pressure)
 * so the existing ML model (trained on ESP32 data) can process it.
 */
function synthesizeSensorDataFromCanvas(strokes) {
    if (!strokes || strokes.length < 2) return [];
    return strokes.map(p => ({
        timestamp: p.t,
        ax: 0, ay: 0, az: 1.0, // Neutral gravity
        gx: 0, gy: 0, gz: 0,
        pressure: 1.0          // CRITICAL: server.py ignores data if pressure < 0.1
    }));
}

/**
 * Simulate ML prediction (Fallback when no BLE is connected).
 */
function simulateMLPrediction(sensorData, canvasStrokeData) {
    // Disabled fallback simulation entirely based on user request.
    console.warn("⚠️ Simulation is explicitly disabled.");
    return null;
}

/**
 * Analyze canvas strokes to extract basic features.
 */
function analyzeStrokes(data) {
    if (!data || data.length === 0) return { complexity: 0.5, strokes: 0, direction: 'mixed' };

    const moves = data.filter(d => d.type === 'move');
    const starts = data.filter(d => d.type === 'start').length;

    const xs = moves.map(d => d.x);
    const ys = moves.map(d => d.y);
    const width = Math.max(...xs) - Math.min(...xs);
    const height = Math.max(...ys) - Math.min(...ys);
    const aspectRatio = width / (height || 1);

    const strokeCount = starts;

    let totalDx = 0, totalDy = 0;
    for (let i = 1; i < moves.length; i++) {
        totalDx += moves[i].x - moves[i - 1].x;
        totalDy += moves[i].y - moves[i - 1].y;
    }

    return {
        complexity: Math.min(1, moves.length / 60),
        strokes: strokeCount,
        aspectRatio,
        width, height,
        dominantDx: totalDx,
        dominantDy: totalDy,
    };
}

/**
 * Guess a letter based on stroke analysis (Heuristic for canvas fallback)
 */
function guessLetterFromStrokes(analysis) {
    const {
        aspectRatio,
        strokes,
        width,
        height,
        complexity,
        dominantDx,
        dominantDy
    } = analysis;

    // 1 stroke
    if (strokes <= 1) {
        if (aspectRatio > 1.2) return 'O'; // Wide and circular
        if (aspectRatio < 0.4) return 'I'; // Very thin/tall
        if (dominantDy > 0 && Math.abs(dominantDx) < 20) return 'L';
        return 'C';
    }

    // 2 strokes
    if (strokes === 2) {
        if (aspectRatio > 0.8) return 'X';
        return 'T';
    }

    // 3 strokes
    if (strokes === 3) {
        if (aspectRatio > 1.0) return 'A';
        return 'H';
    }

    // 4+ strokes
    if (strokes >= 4) {
        if (aspectRatio > 1.2) return 'M';
        return 'E';
    }

    return 'S';
}

/**
 * Get letters that look similar to the given letter.
 */
function getSimilarLetters(letter) {
    const similarMap = {
        'A': ['H', 'R', 'N'], 'B': ['D', 'P', 'R'], 'C': ['G', 'O', 'U'],
        'D': ['B', 'O', 'P'], 'E': ['F', 'L', 'B'], 'F': ['E', 'T', 'P'],
        'G': ['C', 'O', 'Q'], 'H': ['A', 'N', 'M'], 'I': ['J', 'L', 'T'],
        'J': ['I', 'U', 'L'], 'K': ['X', 'R', 'H'], 'L': ['I', 'J', 'T'],
        'M': ['N', 'W', 'H'], 'N': ['M', 'H', 'U'], 'O': ['Q', 'C', 'D'],
        'P': ['R', 'B', 'D'], 'Q': ['O', 'G', 'D'], 'R': ['P', 'B', 'K'],
        'S': ['Z', 'C', 'G'], 'T': ['I', 'F', 'L'], 'U': ['V', 'J', 'N'],
        'V': ['U', 'W', 'Y'], 'W': ['V', 'M', 'U'], 'X': ['K', 'Y', 'Z'],
        'Y': ['V', 'X', 'U'], 'Z': ['S', 'X', 'N'],
    };
    return similarMap[letter] || ['A', 'E', 'O'];
}

/**
 * Generate top-3 predictions list.
 */
function generateTopPredictions(primary, primaryConf) {
    const results = [{ letter: primary, confidence: primaryConf }];

    const similar = getSimilarLetters(primary);
    const remaining = 1 - primaryConf;

    const second = similar[0];
    const secondConf = Math.round((remaining * (0.4 + Math.random() * 0.3)) * 100) / 100;
    results.push({ letter: second, confidence: secondConf });

    const third = similar[1];
    const thirdConf = Math.round((remaining - secondConf) * 100) / 100;
    results.push({ letter: third, confidence: Math.max(0.01, thirdConf) });

    return results;
}


// ============================================================
// LETTER SUBMISSION & RESULT
// ============================================================
async function submitLetter() {
    let hasSensorData = false;
    let sensorReadings = [];

    // 1. Collect ESP32 sensor data if WiFi is connected
    if (APP_STATE.wifiConnected && typeof stopRecording === 'function') {
        sensorReadings = stopRecording() || [];
        hasSensorData = sensorReadings.length > 30;
        console.log(`📊 Collected ${sensorReadings.length} ESP32 readings`);
    }

    // 2. Locate the "Check" button to prevent double-clicks
    const checkBtn = document.querySelector('.action-buttons .btn-primary');
    let originalText = "";

    if (checkBtn) {
        originalText = checkBtn.innerHTML;
        checkBtn.innerHTML = "⏳ Thinking...";
        checkBtn.disabled = true;
    }

    // 3. Trigger the brain animation overlay
    if (typeof showThinkingOverlay === "function") {
        showThinkingOverlay();
    }

    try {
        // 4. Call the ML prediction (Handles both Pen and Canvas data)
        const prediction = await runMLPrediction(sensorReadings, strokeData);

        if (!prediction || prediction.predictedLetter === "?") {
            showToast("Hmm, I couldn't read that. Try again! 🤔");
            return; // Exit early if prediction fails
        }

        const { predictedLetter, confidence, topPredictions } = prediction;

        // 5. Determine stars based on confidence levels
        let starsEarned = 0;
        if (confidence >= 0.85) starsEarned = 3;
        else if (confidence >= 0.65) starsEarned = 2;
        else if (confidence >= 0.40) starsEarned = 1;

        // 6. Practice Mode Logic: Check if it matches the target letter
        let matchesTarget = true;
        if (APP_STATE.currentMode === "practice" && APP_STATE.currentLetter) {
            matchesTarget = predictedLetter === APP_STATE.currentLetter;
            if (!matchesTarget) {
                starsEarned = Math.max(0, starsEarned - 1); // Penalty for wrong letter
            }
        }

        // 7. Update and Save Progress
        if (!APP_STATE.progress[predictedLetter]) {
            APP_STATE.progress[predictedLetter] = {
                stars: 0,
                attempts: 0,
                bestConfidence: 0
            };
        }

        const letterProgress = APP_STATE.progress[predictedLetter];
        letterProgress.stars = Math.min(3, Math.max(letterProgress.stars, starsEarned));
        letterProgress.attempts = (letterProgress.attempts || 0) + 1;
        letterProgress.bestConfidence = Math.max(letterProgress.bestConfidence || 0, confidence);

        saveProgress();
        savePracticeSession({
            id: `session_${Date.now()}`,
            timestamp: new Date().toISOString(),
            mode: APP_STATE.currentMode,
            targetLetter: APP_STATE.currentLetter,
            predictedLetter,
            confidence,
            starsEarned,
            matchesTarget
        });

        // 8. Navigate to Result Screen
        navigateTo("result", {
            predictedLetter,
            confidence,
            starsEarned,
            topPredictions,
            matchesTarget,
            targetLetter: APP_STATE.currentLetter,
            mode: APP_STATE.currentMode
        });

    } catch (e) {
        console.error("Critical Submission Error:", e);
        showToast("Oops, something went wrong with the AI!");
    } finally {
        // 9. Clean up: Hide overlay and re-enable button
        if (typeof hideThinkingOverlay === "function") {
            hideThinkingOverlay();
        }

        if (checkBtn) {
            checkBtn.innerHTML = originalText;
            checkBtn.disabled = false;
        }
    }
}


function setupResultScreen(data) {
    const {
        predictedLetter, confidence, starsEarned,
        topPredictions, matchesTarget, targetLetter, mode
    } = data;

    const iconEl = document.getElementById('result-icon');
    const titleEl = document.getElementById('result-title');
    const detailEl = document.getElementById('result-detail');
    const starsEl = document.getElementById('result-stars');
    const nextBtn = document.getElementById('result-next-btn');
    const recognizedEl = document.getElementById('recognized-letter');
    const confValueEl = document.getElementById('confidence-value');
    const confBarEl = document.getElementById('confidence-bar-fill');
    const predictionsEl = document.getElementById('predictions-list');

    // -- Recognized Letter --
    recognizedEl.textContent = predictedLetter;

    // -- Confidence Meter --
    const confPercent = Math.round(confidence * 100);
    confValueEl.textContent = `${confPercent}%`;

    // Animate confidence bar
    confBarEl.style.width = '0%';
    confBarEl.className = 'confidence-bar-fill';
    if (confPercent >= 85) confBarEl.classList.add('high');
    else if (confPercent >= 65) confBarEl.classList.add('medium');
    else confBarEl.classList.add('low');

    setTimeout(() => {
        confBarEl.style.width = `${confPercent}%`;
    }, 300);

    // -- Top Predictions --
    if (predictionsEl && topPredictions) {
        predictionsEl.innerHTML = `
            <p class="predictions-title">Top Guesses</p>
            ${topPredictions.map((p, i) => `
                <div class="prediction-item ${i === 0 ? 'primary' : ''}">
                    <span class="prediction-letter">${p.letter}</span>
                    <div class="prediction-bar-bg">
                        <div class="prediction-bar-fill" style="width: ${Math.round(p.confidence * 100)}%; transition-delay: ${i * 0.15}s"></div>
                    </div>
                    <span class="prediction-pct">${Math.round(p.confidence * 100)}%</span>
                </div>
            `).join('')}
        `;
    }

    // -- Stars --
    starsEl.innerHTML = '';
    for (let i = 0; i < 3; i++) {
        const star = document.createElement('span');
        star.className = 'star';
        star.textContent = i < starsEarned ? '⭐' : '☆';
        star.style.animationDelay = `${i * 0.2}s`;
        if (i >= starsEarned) {
            star.style.fontSize = '2.5rem';
            star.style.color = '#DDD';
        }
        starsEl.appendChild(star);
    }

    // -- Message & Icon --
    const isHighConf = confidence >= 0.85;
    const isMedConf = confidence >= 0.65;

    if (mode === 'practice' && targetLetter) {
        // PRACTICE MODE
        if (matchesTarget && isHighConf) {
            iconEl.className = 'result-animation result-success';
            iconEl.textContent = '🎉';
            titleEl.className = 'result-message success';
            titleEl.textContent = randomFrom(ENCOURAGEMENTS_HIGH);
            detailEl.textContent = `You wrote "${targetLetter}" perfectly!`;
            launchConfetti();
            speak(randomFrom([
                `Amazing! You wrote ${targetLetter} perfectly!`,
                `Great job with the letter ${targetLetter}!`,
            ]));
        } else if (matchesTarget) {
            iconEl.className = 'result-animation result-success';
            iconEl.textContent = '👍';
            titleEl.className = 'result-message success';
            titleEl.textContent = randomFrom(ENCOURAGEMENTS_MEDIUM);
            detailEl.textContent = `I recognized "${targetLetter}"! Keep practicing for more stars!`;
            speak(`Good job! I can see the letter ${targetLetter}!`);
        } else {
            iconEl.className = 'result-animation result-tryagain';
            iconEl.textContent = '🤔';
            titleEl.className = 'result-message tryagain';
            titleEl.textContent = `Hmm, that looks like "${predictedLetter}"`;
            detailEl.textContent = `I was looking for "${targetLetter}". Let's try again!`;
            speak(`Hmm, that looks like ${predictedLetter}. Let's try ${targetLetter} again!`);
        }

        nextBtn.textContent = matchesTarget ? '✏️ Write Again' : `✏️ Try "${targetLetter}" Again`;
        nextBtn.onclick = () => startPractice(targetLetter);
    } else {
        // FREE WRITE MODE
        if (isHighConf) {
            iconEl.className = 'result-animation result-success';
            iconEl.textContent = '🎉';
            titleEl.className = 'result-message success';
            titleEl.textContent = randomFrom(ENCOURAGEMENTS_HIGH);
            detailEl.textContent = `I'm ${confPercent}% sure that's the letter "${predictedLetter}"!`;
            launchConfetti();
            speak(`Wow! That's a beautiful ${predictedLetter}!`);
        } else if (isMedConf) {
            iconEl.className = 'result-animation result-success';
            iconEl.textContent = '👍';
            titleEl.className = 'result-message success';
            titleEl.textContent = randomFrom(ENCOURAGEMENTS_MEDIUM);
            detailEl.textContent = `I think that's the letter "${predictedLetter}" — ${confPercent}% confident!`;
            speak(`I think that's ${predictedLetter}! Nice work!`);
        } else {
            iconEl.className = 'result-animation result-tryagain';
            iconEl.textContent = '🤔';
            titleEl.className = 'result-message tryagain';
            titleEl.textContent = randomFrom(ENCOURAGEMENTS_LOW);
            detailEl.textContent = `My best guess is "${predictedLetter}" but I'm only ${confPercent}% sure. Try writing more clearly!`;
            speak(`Hmm, I think that might be ${predictedLetter}. Let's try again!`);
        }

        nextBtn.textContent = '✏️ Write Another Letter';
        nextBtn.onclick = () => startFreeWrite();
    }

    updateStarCounters();
}


// ============================================================
// PROGRESS SCREEN
// ============================================================
function updateProgressScreen() {
    const totalStars = getTotalStars();
    const mastered = getMasteredCount();
    const practicing = getLettersPracticed() - mastered;
    const history = getPracticeHistory();
    const successfulSessions = history.filter(session => session.matchesTarget && session.confidence >= 0.65).length;
    const accuracy = history.length ? Math.round((successfulSessions / history.length) * 100) : 0;

    const statMastered = document.getElementById('stat-mastered');
    const statPracticing = document.getElementById('stat-practicing');
    if (statMastered) statMastered.textContent = mastered;
    if (statPracticing) statPracticing.textContent = practicing;
    const statSessions = document.getElementById('stat-sessions');
    const statAccuracy = document.getElementById('stat-accuracy');
    if (statSessions) statSessions.textContent = history.length;
    if (statAccuracy) statAccuracy.textContent = `${accuracy}%`;

    const percent = Math.round((mastered / 26) * 100);
    const pctEl = document.getElementById('progress-pct');
    const arcEl = document.getElementById('progress-arc');
    if (pctEl) pctEl.textContent = `${percent}%`;
    if (arcEl) {
        const circumference = 326.7;
        const offset = circumference - (circumference * percent / 100);
        arcEl.style.strokeDashoffset = offset;
    }

    updateProfileUI();
    renderAchievements();
    renderHistory(history);
}

function renderHistory(history = getPracticeHistory()) {
    const list = document.getElementById('history-list');
    const caption = document.getElementById('history-caption');
    if (!list) return;
    if (caption) caption.textContent = history.length ? `${history.length} saved session${history.length === 1 ? '' : 's'}` : 'Saved on this device';
    if (!history.length) {
        list.innerHTML = '<div class="empty-history"><span>✏️</span><p>Your practice sessions will appear here.</p><button class="btn btn-secondary" onclick="navigateTo(\'home\')">Start practicing</button></div>';
        return;
    }
    list.innerHTML = history.slice(0, 8).map(session => {
        const correct = session.matchesTarget && session.confidence >= 0.65;
        const date = new Date(session.timestamp);
        const dateText = Number.isNaN(date.getTime()) ? 'Recent' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        const target = session.targetLetter ? `Target ${escapeHTML(session.targetLetter)}` : 'Free write';
        return `<div class="history-item">
            <span class="history-letter ${correct ? 'correct' : ''}">${escapeHTML(session.predictedLetter || '?')}</span>
            <span class="history-info"><strong>${correct ? 'Great match!' : 'Good try!'}</strong><small>${target} · ${dateText}</small></span>
            <span class="history-result"><b>${Math.round((session.confidence || 0) * 100)}%</b><small>${'⭐'.repeat(session.starsEarned || 0) || '—'}</small></span>
        </div>`;
    }).join('');
}

function renderAchievements() {
    const list = document.getElementById('achievement-list');
    if (!list) return;

    list.innerHTML = ACHIEVEMENTS.map(ach => {
        const unlocked = ach.check(APP_STATE.progress);
        return `
            <div class="achievement-card" style="${unlocked ? '' : 'opacity: 0.4;'}">
                <div class="achievement-icon" style="background: ${unlocked ? 'linear-gradient(135deg, #FFF8E1, #FFE082)' : 'linear-gradient(135deg, #F5F5F5, #E0E0E0)'};">
                    ${unlocked ? ach.icon : '🔒'}
                </div>
                <div class="achievement-info">
                    <h4>${ach.title}</h4>
                    <p>${ach.desc}</p>
                </div>
            </div>
        `;
    }).join('');
}


// ============================================================
// SETTINGS
// ============================================================
function updateSettingsScreen() {
    const wifiStatus = document.getElementById('settings-wifi-status');
    if (wifiStatus) {
        wifiStatus.textContent = APP_STATE.wifiConnected ? 'Connected ✅' : 'Not connected';
    }
    const soundStatus = document.getElementById('sound-status');
    if (soundStatus) {
        soundStatus.textContent = APP_STATE.soundEnabled ? 'Enabled' : 'Disabled';
    }
}

function toggleSound() {
    APP_STATE.soundEnabled = !APP_STATE.soundEnabled;
    updateSettingsScreen();
    showToast(APP_STATE.soundEnabled ? '🔊 Voice feedback on' : '🔇 Voice feedback off');
}

function resetProgress() {
    if (confirm('Are you sure you want to reset all progress? ⚠️')) {
        APP_STATE.progress = {};
        const profile = getActiveProfile();
        if (profile) profile.history = [];
        saveProgress();
        updateStarCounters();
        updateSettingsScreen();
        showToast('🔄 Progress reset!');
        speak("All clean! Let's start fresh!");
    }
}


// ============================================================
// WIFI CONNECTION
// ============================================================
function showWiFiModal() {
    document.getElementById('wifi-modal').classList.remove('hidden');
    document.getElementById('wifi-connect-btn').classList.remove('hidden');
    const ipInput = document.getElementById('wifi-ip-input');
    if (ipInput && !ipInput.value) {
        ipInput.value = localStorage.getItem('last_esp32_ip') || '';
    }
    document.getElementById('wifi-modal-text').textContent = 'Enter the IP address of your ESP32 on the WiFi network.';
}

function closeWiFiModal() {
    document.getElementById('wifi-modal').classList.add('hidden');
}

async function connectSensorIP() {
    const connectBtn = document.getElementById('wifi-connect-btn');
    const modalText = document.getElementById('wifi-modal-text');
    const ipInput = document.getElementById('wifi-ip-input');
    const ip = ipInput ? ipInput.value.trim() : '';

    if (!ip && typeof connectToSensor === 'function') {
        modalText.textContent = 'Please enter a valid IP address.';
        return;
    }

    if (typeof connectToSensor === 'function') {
        connectBtn.classList.add('hidden');
        modalText.textContent = `Connecting to ws://${ip}:81...`;

        const connected = await connectToSensor(ip);

        if (connected) {
            modalText.textContent = '✅ ESP32 Sensor connected!';
            localStorage.setItem('last_esp32_ip', ip);
            setTimeout(() => closeWiFiModal(), 1500);
        } else {
            connectBtn.classList.remove('hidden');
            modalText.textContent = 'Connection failed. Is the IP correct and ESP32 running?';
        }
    } else {
        // Fallback: Simulated connection if wifi.js is not loaded
        connectBtn.classList.add('hidden');
        modalText.textContent = `Connecting to ws://${ip}:81...`;
        setTimeout(() => {
            APP_STATE.wifiConnected = true;
            modalText.textContent = '✅ ESP32 Sensor connected! (Demo mode)';
            if (typeof updateWiFiUI === 'function') updateWiFiUI(true);
            showToast('📡 Sensor connected (demo)');
            speak('Sensor connected! Ready to write!');
            setTimeout(() => closeWiFiModal(), 1500);
        }, 1500);
    }
}


// ============================================================
// CONFETTI 🎉
// ============================================================
function launchConfetti() {
    const container = document.getElementById('confetti-container');
    if (!container) return;

    container.innerHTML = '';
    const colors = ['#6C63FF', '#FF6B9D', '#FFD93D', '#6BCB77', '#4D96FF', '#FF8C42', '#C77DFF'];

    for (let i = 0; i < 50; i++) {
        const piece = document.createElement('div');
        piece.className = 'confetti-piece';
        piece.style.left = `${Math.random() * 100}%`;
        piece.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
        piece.style.animationDelay = `${Math.random() * 0.8}s`;
        piece.style.animationDuration = `${2 + Math.random() * 2}s`;
        piece.style.width = `${6 + Math.random() * 8}px`;
        piece.style.height = `${6 + Math.random() * 8}px`;
        piece.style.borderRadius = Math.random() > 0.5 ? '50%' : '2px';
        piece.style.transform = `rotate(${Math.random() * 360}deg)`;
        container.appendChild(piece);
    }

    setTimeout(() => { container.innerHTML = ''; }, 4000);
}


// ============================================================
// VOICE FEEDBACK
// ============================================================
function speak(text) {
    if (!APP_STATE.soundEnabled) return;
    if (!('speechSynthesis' in window)) return;

    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.85;
    utterance.pitch = 1.15;
    utterance.volume = 0.9;

    const voices = window.speechSynthesis.getVoices();
    const preferred = voices.find(v =>
        v.lang.startsWith('en') && (v.name.includes('Female') || v.name.includes('Samantha') || v.name.includes('Google'))
    ) || voices.find(v => v.lang.startsWith('en'));

    if (preferred) utterance.voice = preferred;

    window.speechSynthesis.speak(utterance);
}

if ('speechSynthesis' in window) {
    window.speechSynthesis.onvoiceschanged = () => {
        window.speechSynthesis.getVoices();
    };
}


// ============================================================
// TOAST NOTIFICATIONS
// ============================================================
function showToast(message, duration = 2500) {
    const toast = document.getElementById('toast');
    if (!toast) return;

    toast.textContent = message;
    toast.classList.add('show');

    setTimeout(() => { toast.classList.remove('show'); }, duration);
}


// ============================================================
// FLOATING STARS BACKGROUND
// ============================================================
function createFloatingStars() {
    const container = document.getElementById('floatingStars');
    if (!container) return;

    const emojis = ['⭐', '✨', '🌟', '💫', '✏️', '📝'];

    for (let i = 0; i < 12; i++) {
        const star = document.createElement('span');
        star.className = 'floating-star';
        star.textContent = emojis[Math.floor(Math.random() * emojis.length)];
        star.style.left = `${Math.random() * 100}%`;
        star.style.top = `${Math.random() * 100}%`;
        star.style.animationDelay = `${Math.random() * 5}s`;
        star.style.animationDuration = `${5 + Math.random() * 5}s`;
        star.style.fontSize = `${1 + Math.random() * 1.5}rem`;
        container.appendChild(star);
    }
}


// ============================================================
// UTILITY
// ============================================================
function randomFrom(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
}


// ============================================================
// INITIALIZATION
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
    createFloatingStars();
    setupProfilePicker();
    updateProfileUI();
    updateStarCounters();

    const mascot = document.getElementById('mascot');
    if (mascot) {
        mascot.addEventListener('click', () => {
            mascot.style.animation = 'none';
            void mascot.offsetHeight;
            mascot.style.animation = 'bounceIn 0.6s cubic-bezier(0.68, -0.55, 0.27, 1.55)';
            speak("Hi! I'm Pencil Pete! Let's learn to write!");
        });
    }

    console.log('✏️ WriteEasy App v2.0 loaded! (Free Write + ML Recognition)');
    console.log('📊 Progress:', APP_STATE.progress);
});
