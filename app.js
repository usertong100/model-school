const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

const STORAGE_KEY = 'plpMss2026State_v1';
const MAX_SCORE = 350;
const PASS_SCORE = 245;

const STANDARD_TITLES = {
	1: 'ស្តង់ដាទី១៖ លទ្ធផលសិក្សារបស់សិស្ស',
	2: 'ស្តង់ដាទី២៖ ការបង្រៀន និងរៀន',
	3: 'ស្តង់ដាទី៣៖ ការចូលរួមរបស់សហគមន៍',
	4: 'ស្តង់ដាទី៤៖ អភិបាលកិច្ចសាលារៀន',
	5: 'ស្តង់ដាទី៥៖ គណនេយ្យភាពរបស់សាលារៀន',
};

const DEFAULT_SCHOOL_PROFILE = {
	schoolName: 'សាលាបឋមសិក្សាគំរូ',
	schoolCode: '',
	province: '',
	district: '',
	commune: '',
	academicYear: '2026-2027',
	principalName: 'នាយកសាលា',
	principalPhone: '',
	evaluatorName: '',
};

let indicators = [];
let folders = [];
let state = loadState();

let activeStep = 1; // 1..5 or 'all'
let activeFolderNo = 1; // 1..29
let activeFolderScope = 'all';
let showAllArchiveDocs = false;
let editingDocId = null;
let lastBeforeSpellcheck = null;
let lastSearchAnswer = '';
let lastEditorCitations = [];
let pendingUploadTarget = { folderNo: 1, indicatorUid: '' };
const sessionFileUrls = new Map();

const openMethods = new Set();
const openFormulas = new Set();

function loadState() {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (raw) {
			const parsed = JSON.parse(raw);
			return {
				schoolProfile: { ...DEFAULT_SCHOOL_PROFILE, ...(parsed.schoolProfile || {}) },
				assessments: parsed.assessments || {},
				documents: Array.isArray(parsed.documents) ? parsed.documents : [],
				reportNarrative: {
					strengths: parsed.reportNarrative?.strengths || '',
					weaknesses: parsed.reportNarrative?.weaknesses || '',
					recommendations: parsed.reportNarrative?.recommendations || '',
					conclusion: parsed.reportNarrative?.conclusion || '',
				},
				activities: Array.isArray(parsed.activities) ? parsed.activities : [],
			};
		}
	} catch (err) {
		console.warn('Could not parse saved state:', err);
	}
	return {
		schoolProfile: { ...DEFAULT_SCHOOL_PROFILE },
		assessments: {},
		documents: [],
		reportNarrative: { strengths: '', weaknesses: '', recommendations: '', conclusion: '' },
		activities: [],
	};
}

function saveState() {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
		return true;
	} catch (err) {
		console.error('Storage quota exceeded:', err);
		showToast('ទំហំផ្ទុកក្នុង Browser ជិតពេញហើយ។ សូមនាំចេញ JSON បម្រុងទុក ឬលុបឯកសារធំៗខ្លះ។', true);
		return false;
	}
}

function escapeHtml(value) {
	return String(value ?? '')
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

function normalizeDigits(str) {
	const khmer = '០១២៣៤៥៦៧៨៩';
	return String(str ?? '').replace(/[០-៩]/g, (ch) => String(khmer.indexOf(ch)));
}

function toKhmerDigits(val) {
	const khmer = '០១២៣៤៥៦៧៨៩';
	return String(val ?? '').replace(/\d/g, (d) => khmer[Number(d)]);
}

function parseNum(str) {
	const cleaned = normalizeDigits(str).replace(/,/g, '').trim();
	if (!cleaned) return null;
	const n = Number(cleaned);
	return Number.isFinite(n) ? n : null;
}

function showToast(message, isError = false) {
	const container = $('#toastContainer');
	if (!container) return;
	const el = document.createElement('div');
	el.className = `toast ${isError ? 'error' : ''}`;
	el.textContent = message;
	container.appendChild(el);
	setTimeout(() => {
		el.remove();
	}, 4200);
}

function logActivity(kind, title, detail) {
	state.activities.unshift({
		kind,
		title,
		detail,
		createdAt: new Date().toISOString(),
	});
	state.activities = state.activities.slice(0, 12);
	saveState();
	renderActivities();
}

function formatTimeAgo(iso) {
	if (!iso) return 'ថ្មីៗនេះ';
	const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
	if (diffSec < 60) return 'អម្បាញ់មិញ';
	if (diffSec < 3600) return `${Math.floor(diffSec / 60)} នាទីមុន`;
	if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} ម៉ោងមុន`;
	return new Date(iso).toLocaleDateString('km-KH');
}

function getAssessment(uid) {
	return state.assessments[uid] || {};
}

function calculateFormulaValue(item, numVal, denVal) {
	const f = item.formula;
	if (!f || f.direction === 'qualitative') return null;
	if (f.type === 'count') {
		return numVal === null ? null : Number(numVal.toFixed(2));
	}
	if (f.type === 'dropout_complement') {
		if (numVal === null || denVal === null) return null;
		return Number(Math.max(0, 100 - (numVal + denVal)).toFixed(2));
	}
	if (numVal === null || denVal === null || denVal <= 0) return null;
	const mult = f.multiplier ?? 1;
	return Number(((numVal / denVal) * mult).toFixed(2));
}

function suggestScoreFromValue(item, rawVal) {
	const f = item.formula;
	if (!f || f.direction === 'qualitative' || !Array.isArray(f.thresholds)) return null;
	const val = parseNum(rawVal);
	if (val === null) return null;
	const [t1, t2, t3, t4] = f.thresholds;
	if (f.direction === 'higher') {
		if (f.strictTop ? val > t4 : val >= t4) return 5;
		if (val > t3) return 4;
		if (val > t2) return 3;
		if (val > t1) return 2;
		return 1;
	}
	if (f.direction === 'lower') {
		if (val <= t4) return 5;
		if (val <= t3) return 4;
		if (val <= t2) return 3;
		if (val < t1) return 2;
		return 1;
	}
	return null;
}

function getStandardStats() {
	return [1, 2, 3, 4, 5].map((stdIdx) => {
		const items = indicators.filter((i) => i.standardIndex === stdIdx);
		const completed = items.filter((i) => Number(getAssessment(i.uid).score) > 0).length;
		const score = items.reduce((sum, i) => sum + (Number(getAssessment(i.uid).score) || 0), 0);
		const maxScore = items.length * 5;
		const percent = maxScore ? Math.round((score / maxScore) * 100) : 0;
		const folderCount = folders.filter((f) => f.standardIndex === stdIdx).length;
		return {
			standardIndex: stdIdx,
			standard: STANDARD_TITLES[stdIdx],
			total: items.length,
			completed,
			score,
			maxScore,
			percent,
			folderCount,
		};
	});
}

function getOverallStats() {
	const byStd = getStandardStats();
	const completed = byStd.reduce((s, x) => s + x.completed, 0);
	const totalScore = byStd.reduce((s, x) => s + x.score, 0);
	const overallPercent = MAX_SCORE ? Number(((totalScore / MAX_SCORE) * 100).toFixed(1)) : 0;
	const completionPercent = indicators.length ? Math.round((completed / indicators.length) * 100) : 0;
	const coveredFolders = new Set(state.documents.map((d) => Number(d.folderNo))).size;
	const needsAttention = indicators.filter((item) => {
		const s = Number(getAssessment(item.uid).score) || 0;
		return s === 0 || s < 3;
	}).length;
	const passed = totalScore >= PASS_SCORE;
	return {
		byStd,
		completed,
		totalScore,
		overallPercent,
		completionPercent,
		coveredFolders,
		needsAttention,
		passed,
	};
}

async function init() {
	try {
		const [indRes, folRes] = await Promise.all([fetch('indicators.json'), fetch('folders.json')]);
		indicators = await indRes.json();
		folders = await folRes.json();
	} catch (err) {
		console.error('Failed to load JSON data:', err);
		showToast('មិនអាចផ្ទុកទិន្នន័យសូចនាករ ៧០ និងថត ២៩ បានទេ។', true);
		indicators = [];
		folders = [];
	}

	populateStandardSelect();
	renderSchoolProfile();
	renderOverview();
	renderAssessmentView();
	renderDocumentsView();
	renderOfficialReport();
	bindGlobalEvents();
}

function renderSchoolProfile() {
	const p = state.schoolProfile;
	const locationParts = [p.commune, p.district, p.province].filter(Boolean);
	const locationStr = locationParts.length ? locationParts.join(', ') : 'សូមកំណត់ទីតាំងសាលា';

	$('#sidebarPrincipal').textContent = p.principalName || 'នាយកសាលា';
	$('#sidebarSchool').textContent = p.schoolName || 'សាលាបឋមសិក្សាគំរូ';
	$('#sidebarAvatar').textContent = (p.principalName || 'ន').trim().charAt(0) || 'ន';
	$('#topYearLabel').textContent = `ឆ្នាំសិក្សា ${p.academicYear || '2026-2027'}`;

	$('#bannerSchoolName').textContent = p.schoolName || 'សាលាបឋមសិក្សាគំរូ';
	$('#bannerSchoolCode').textContent = p.schoolCode || 'មិនទាន់បញ្ចូលលេខកូដ';
	$('#bannerAcademicYear').textContent = p.academicYear || '2026-2027';
	$('#bannerLocation').textContent = locationStr;
}

function renderOverview() {
	const stats = getOverallStats();
	$('#completedCount').textContent = `${stats.completed} / ${indicators.length}`;
	$('#progressPercentBadge').textContent = `${stats.completionPercent}%`;
	$('#progressRing').style.setProperty('--progress', stats.completionPercent);
	$('#progressRingLabel').textContent = `${stats.completionPercent}%`;

	$('#totalScoreValue').textContent = String(stats.totalScore);
	$('#totalScorePercent').textContent = `${stats.overallPercent}%`;
	$('#totalScoreMeter').style.width = `${Math.min(100, stats.overallPercent)}%`;

	$('#foldersCoveredCount').textContent = `${stats.coveredFolders} / 29`;
	$('#documentCount').textContent = String(state.documents.length);
	$('#needsAttention').textContent = String(stats.needsAttention);

	const statusEl = $('#bannerPassStatus');
	if (stats.completed === 0) {
		statusEl.textContent = 'មិនទាន់ចាប់ផ្តើមវាយតម្លៃ (0 / 350)';
		statusEl.className = 'status-text pending';
	} else if (stats.passed) {
		statusEl.textContent = `ជាប់ស្តង់ដាសាលាគំរូ (${stats.totalScore}/350 • ${stats.overallPercent}%)`;
		statusEl.className = 'status-text pass';
	} else {
		statusEl.textContent = `មិនទាន់គ្រប់លក្ខខណ្ឌ (${stats.totalScore}/245 ពិន្ទុ • ${stats.overallPercent}%)`;
		statusEl.className = 'status-text pending';
	}

	$('#standardCards').innerHTML = stats.byStd
		.map(
			(s) => `
      <button class="standard-card" data-jump-step="${s.standardIndex}" type="button">
        <div class="standard-card-head">
          <b>${toKhmerDigits(s.standardIndex)}</b>
          <span class="trend good">${s.percent}%</span>
        </div>
        <h3>${escapeHtml(s.standard)}</h3>
        <div class="mini-progress"><i style="width:${s.percent}%"></i></div>
        <div class="standard-card-foot">
          <span>${toKhmerDigits(s.folderCount)} គន្លឹះ • ${s.completed}/${s.total} រង</span>
          <strong>${s.score}/${s.maxScore}</strong>
        </div>
      </button>`
		)
		.join('');

	$$('#standardCards .standard-card').forEach((btn) => {
		btn.addEventListener('click', () => {
			activeStep = Number(btn.dataset.jumpStep);
			$('#standardFilter').value = String(activeStep);
			switchView('standards');
			renderAssessmentView();
		});
	});

	renderActivities();
}

function renderActivities() {
	const box = $('#activityList');
	if (!box) return;
	if (!state.activities.length) {
		box.innerHTML = `
      <div class="activity">
        <div class="activity-icon check">✓</div>
        <div>
          <strong>ប្រព័ន្ធរួចរាល់ (៥ ស្តង់ដា • ២៩ ថត • ៧០ សូចនាករ)</strong>
          <span>ចាប់ផ្តើមបំពេញព័ត៌មានសាលា វាយតម្លៃសូចនាករ ឬប្រើ AI ផលិតឯកសារ</span>
        </div>
      </div>`;
		return;
	}
	const icons = { check: '✓', upload: '📁', edit: '✨' };
	box.innerHTML = state.activities
		.slice(0, 6)
		.map(
			(a) => `
      <div class="activity">
        <div class="activity-icon ${escapeHtml(a.kind || 'edit')}">${icons[a.kind] || '•'}</div>
        <div>
          <strong>${escapeHtml(a.title)}</strong>
          <span>${escapeHtml(a.detail)} • ${formatTimeAgo(a.createdAt)}</span>
        </div>
      </div>`
		)
		.join('');
}

function populateStandardSelect() {
	const sel = $('#standardFilter');
	sel.innerHTML =
		'<option value="all">ស្តង់ដាទាំង ៥ (៧០ សូចនាករ)</option>' +
		[1, 2, 3, 4, 5].map((i) => `<option value="${i}">${escapeHtml(STANDARD_TITLES[i])}</option>`).join('');
	sel.value = String(activeStep);
}

function populateFolderWithinStepFilter() {
	const sel = $('#folderWithinStepFilter');
	const prev = sel.value;
	const relevantFolders =
		activeStep === 'all'
			? folders.filter((f) => f.type === 'indicator_group')
			: folders.filter((f) => f.standardIndex === Number(activeStep));
	sel.innerHTML =
		'<option value="all">សូចនាករគន្លឹះ / ថតទាំងអស់</option>' +
		relevantFolders
			.map((f) => `<option value="${f.folderNo}">ថត ${f.folderNo}៖ ${escapeHtml(f.name)}</option>`)
			.join('');
	if ([...sel.options].some((o) => o.value === prev)) {
		sel.value = prev;
	} else {
		sel.value = 'all';
	}
}

function renderAssessmentView() {
	const byStd = getStandardStats();
	$('#stepperSteps').innerHTML =
		byStd
			.map((s) => {
				const isDone = s.total > 0 && s.completed === s.total;
				const isActive = Number(activeStep) === s.standardIndex;
				return `
          <button class="step-btn ${isActive ? 'active' : ''} ${isDone ? 'done' : ''}" data-step="${s.standardIndex}" type="button">
            <span class="step-num">${isDone ? '✓' : toKhmerDigits(s.standardIndex)}</span>
            <span class="step-btn-info">
              <strong>ស្តង់ដាទី${toKhmerDigits(s.standardIndex)}</strong>
              <span>${toKhmerDigits(s.folderCount)}គន្លឹះ/${s.total}រង • ${s.completed}/${s.total}</span>
            </span>
          </button>`;
			})
			.join('') +
		`
      <button class="step-btn ${activeStep === 'all' ? 'active' : ''}" data-step="all" type="button">
        <span class="step-num">៧០</span>
        <span class="step-btn-info">
          <strong>ទាំងអស់</strong>
          <span>បង្ហាញទាំង ៥ ស្តង់ដា</span>
        </span>
      </button>`;

	$$('#stepperSteps .step-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			activeStep = btn.dataset.step === 'all' ? 'all' : Number(btn.dataset.step);
			$('#standardFilter').value = String(activeStep);
			$('#folderWithinStepFilter').value = 'all';
			renderAssessmentView();
		});
	});

	populateFolderWithinStepFilter();

	if (activeStep === 'all') {
		const overall = getOverallStats();
		$('#stepperSummaryTitle').textContent = 'បង្ហាញស្តង់ដាទាំង ៥ (៧០ សូចនាកររង)';
		$('#stepperSummaryScore').textContent = `${overall.totalScore} / ${MAX_SCORE} ពិន្ទុ (${overall.overallPercent}%)`;
	} else {
		const cur = byStd.find((x) => x.standardIndex === Number(activeStep));
		$('#stepperSummaryTitle').textContent = `ជំហានទី ${toKhmerDigits(activeStep)} / ៥ — ${cur.standard} (${toKhmerDigits(cur.folderCount)} សូចនាករគន្លឹះ និង ${toKhmerDigits(cur.total)} សូចនាកររង)`;
		$('#stepperSummaryScore').textContent = `${cur.completed}/${cur.total} ឆ្លើយ • ${cur.score}/${cur.maxScore} ពិន្ទុ (${cur.percent}%)`;
	}

	$('#stepBars').innerHTML = [1, 2, 3, 4, 5]
		.map((idx) => {
			const s = byStd.find((x) => x.standardIndex === idx);
			const cls = s && s.completed === s.total ? 'done' : Number(activeStep) === idx ? 'active' : '';
			return `<div class="step-bar-seg ${cls}"></div>`;
		})
		.join('');

	const prevBtn = $('#prevStepBtn');
	const nextBtn = $('#nextStepBtn');
	if (activeStep === 'all') {
		prevBtn.disabled = true;
		nextBtn.disabled = true;
	} else {
		prevBtn.disabled = Number(activeStep) <= 1;
		nextBtn.disabled = Number(activeStep) >= 5;
	}

	renderIndicatorCards();
}

function renderIndicatorCards() {
	const search = $('#searchInput').value.trim().toLowerCase();
	const stdFilter = $('#standardFilter').value;
	const folderFilter = $('#folderWithinStepFilter').value;
	const statusFilter = $('#statusFilter').value;

	const filtered = indicators.filter((item) => {
		if (stdFilter !== 'all' && item.standardIndex !== Number(stdFilter)) return false;
		if (folderFilter !== 'all' && item.folderNo !== Number(folderFilter)) return false;
		const rec = getAssessment(item.uid);
		const score = Number(rec.score) || 0;
		if (statusFilter === 'completed' && score === 0) return false;
		if (statusFilter === 'pending' && score > 0) return false;
		if (statusFilter === 'weak' && (score === 0 || score >= 3)) return false;
		if (search) {
			const hay = `${item.id} ${item.title} ${item.folderName} ${item.methods || ''}`.toLowerCase();
			if (!hay.includes(search)) return false;
		}
		return true;
	});

	const container = $('#plpIndicatorContainer');
	if (!filtered.length) {
		container.innerHTML = `<div class="empty-small">មិនមានសូចនាករត្រូវនឹងលក្ខខណ្ឌស្វែងរកទេ។</div>`;
		return;
	}

	const grouped = new Map();
	for (const item of filtered) {
		if (!grouped.has(item.folderNo)) grouped.set(item.folderNo, []);
		grouped.get(item.folderNo).push(item);
	}

	container.innerHTML = [...grouped.entries()]
		.map(([folderNo, items]) => {
			const folder = folders.find((f) => f.folderNo === folderNo);
			const answeredInGroup = items.filter((i) => Number(getAssessment(i.uid).score) > 0).length;
			const allDone = answeredInGroup === items.length;
			return `
        <section class="plp-folder-group">
          <div class="plp-folder-header">
            <div class="plp-folder-title">
              <span class="plp-folder-badge">ថតទី ${folderNo}</span>
              <h3>${escapeHtml(folder?.name || items[0].folderName)}</h3>
            </div>
            <div class="plp-folder-right">
              <span class="completion-tag ${allDone ? '' : 'pending'}">
                ${allDone ? '✓' : '•'} ${answeredInGroup}/${items.length} ឆ្លើយ
              </span>
              <button class="secondary-button compact-btn jump-folder-btn" data-folder-no="${folderNo}" type="button">
                📁 មើលថតទី ${folderNo}
              </button>
            </div>
          </div>
          ${items.map((item) => renderSingleIndicatorCard(item)).join('')}
        </section>`;
		})
		.join('');

	bindIndicatorCardEvents();
}

function renderSingleIndicatorCard(item) {
	const rec = getAssessment(item.uid);
	const score = Number(rec.score) || 0;
	const methodOpen = openMethods.has(item.uid);
	const formulaOpen = openFormulas.has(item.uid);
	const f = item.formula || {};
	const linkedDocs = state.documents.filter((d) => d.indicatorUid === item.uid);

	const levelButtons = [1, 2, 3, 4, 5]
		.map((lvl) => {
			const criteria = item.levels?.[String(lvl)] || `កម្រិត ${lvl}`;
			return `
        <button class="level-option ${score === lvl ? 'selected' : ''}" data-uid="${escapeHtml(item.uid)}" data-score="${lvl}" type="button">
          <span class="level-score-label">ពិន្ទុ ${toKhmerDigits(lvl)}</span>
          <span class="level-criteria-text">${escapeHtml(criteria)}</span>
        </button>`;
		})
		.join('');

	const methodsHtml = methodOpen
		? `
      <div class="methods-drawer">
        <ul>
          ${(item.methodsList?.length ? item.methodsList : [item.methods || 'សូមពិនិត្យតាមឯកសារជាក់ស្តែង'])
						.map((m) => `<li>${escapeHtml(m)}</li>`)
						.join('')}
        </ul>
      </div>`
		: '';

	let formulaHtml = '';
	if (formulaOpen) {
		const isQualitative = f.direction === 'qualitative';
		const hasDenominator = !isQualitative && f.type !== 'count' && Boolean(f.denominatorLabel);
		const numVal = rec.numerator ?? '';
		const denVal = rec.denominator ?? '';

		formulaHtml = `
      <div class="formula-drawer">
        <div class="formula-equation-box">
          <div class="formula-lhs">${escapeHtml(item.title)}</div>
          <div class="formula-eq-sign">=</div>
          <div class="formula-rhs">
            ${
							isQualitative
								? `<div class="fraction-box">${escapeHtml(f.expressionText || 'វាយតម្លៃផ្អែកលើគុណភាព និងភស្តុតាងជាក់ស្តែង')}</div>`
								: f.type === 'count'
								? `<div class="fraction-box">${escapeHtml(f.expressionText || f.numeratorLabel)}</div>`
								: f.type === 'dropout_complement'
								? `<div class="fraction-box">១០០% − ( ${escapeHtml(f.numeratorLabel)} + ${escapeHtml(f.denominatorLabel)} )</div>`
								: `
                <div class="fraction-box">
                  <div class="fraction-num"><small>ភាគយក</small>${escapeHtml(f.numeratorLabel)}</div>
                  <div class="fraction-den"><small>ភាគបែង</small>${escapeHtml(f.denominatorLabel)}</div>
                </div>
                ${f.multiplier === 100 ? '<span class="multiplier-tag">× ១០០</span>' : ''}`
						}
          </div>
        </div>
        ${
					!isQualitative
						? `
          <div class="calc-inputs-grid">
            <div class="calc-field">
              <label>${escapeHtml(f.numeratorLabel || 'តួលេខភាគយក')}</label>
              <input type="text" class="calc-num-input" data-uid="${escapeHtml(item.uid)}" value="${escapeHtml(numVal)}" placeholder="បញ្ចូលលេខ..." />
            </div>
            ${
							hasDenominator
								? `
              <div class="calc-field">
                <label>${escapeHtml(f.denominatorLabel || 'តួលេខភាគបែង')}</label>
                <input type="text" class="calc-den-input" data-uid="${escapeHtml(item.uid)}" value="${escapeHtml(denVal)}" placeholder="បញ្ចូលលេខ..." />
              </div>`
								: ''
						}
          </div>
          <div class="calc-result-bar">
            <span>លទ្ធផលគណនាស្វ័យប្រវត្តិ៖ <strong class="calc-live-preview" data-uid="${escapeHtml(item.uid)}">${
							rec.actualValue !== undefined && rec.actualValue !== ''
								? `${escapeHtml(rec.actualValue)}${f.unit === '%' ? '%' : ` ${f.unit || ''}`}`
								: 'សូមបញ្ចូលតួលេខខាងលើ'
						}</strong></span>
            <button class="secondary-button compact-btn apply-calc-btn" data-uid="${escapeHtml(item.uid)}" type="button">
              គណនា និងដាក់ពិន្ទុស្វ័យប្រវត្តិ
            </button>
          </div>`
						: ''
				}
      </div>`;
	}

	const docsChipsHtml = linkedDocs.length
		? linkedDocs
				.map(
					(doc) => `
          <span class="doc-chip">
            ${doc.sourceType === 'ai' ? '✨' : '📄'} ${escapeHtml(doc.title)}
            <button class="open-doc-chip-btn" data-doc-id="${escapeHtml(doc.id)}" type="button">មើល</button>
          </span>`
				)
				.join('')
		: '<span style="color:#859598;">មិនទាន់មានឯកសារភស្តុតាងភ្ជាប់ទេ</span>';

	return `
    <article class="plp-card" id="ind-${escapeHtml(item.uid)}">
      <div class="plp-card-top">
        <div class="plp-card-heading">
          <span class="ind-code-badge">${escapeHtml(item.id)}</span>
          <h4>${escapeHtml(item.title)}<span class="required-star">*</span></h4>
        </div>
        <div class="plp-card-status">
          <span class="completion-tag ${score > 0 ? '' : 'pending'}">${score > 0 ? '✓ ឆ្លើយរួច' : 'រង់ចាំ'}</span>
          <span class="score-chip">${score > 0 ? `ពិន្ទុ ${toKhmerDigits(score)}/៥` : '—/៥'}</span>
        </div>
      </div>

      <div class="plp-toggle-row">
        <button class="plp-toggle-btn toggle-methods-btn ${methodOpen ? 'active' : ''}" data-uid="${escapeHtml(item.uid)}" type="button">
          📄 មធ្យោបាយផ្ទៀងផ្ទាត់ ${methodOpen ? '▴' : '▾'}
        </button>
        <button class="plp-toggle-btn toggle-formula-btn ${formulaOpen ? 'active' : ''}" data-uid="${escapeHtml(item.uid)}" type="button">
          🧮 វិធីគណនា ${formulaOpen ? '▴' : '▾'}
        </button>
        <button class="plp-ai-btn ai-for-ind-btn" data-uid="${escapeHtml(item.uid)}" data-folder-no="${item.folderNo}" type="button">
          ✨ AI ផលិតឯកសារភស្តុតាង
        </button>
      </div>

      ${methodsHtml}
      ${formulaHtml}

      <label class="input-group-label">កម្រិតផ្ទៀងផ្ទាត់សូចនាករ (ជ្រើសរើសពិន្ទុ ១ ដល់ ៥)</label>
      <div class="levels-grid">${levelButtons}</div>

      <div class="actual-and-note-grid">
        <div>
          <label class="input-group-label">${escapeHtml(item.id)} តម្លៃជាក់ស្តែង ${f.unit && f.unit !== 'គុណភាព' ? `(${escapeHtml(f.unit)})` : ''}</label>
          <div class="actual-input-wrap">
            <input
              type="text"
              class="actual-value-input"
              data-uid="${escapeHtml(item.uid)}"
              value="${escapeHtml(rec.actualValue ?? '')}"
              placeholder="${f.direction === 'qualitative' ? 'ឧ. បានអនុវត្តពេញលេញ' : 'ឧ. 95.5 (បញ្ចូលតែលេខ)'}"
            />
            ${
							f.direction !== 'qualitative'
								? `<button class="secondary-button compact-btn auto-score-actual-btn" data-uid="${escapeHtml(item.uid)}" type="button" title="គណនាពិន្ទុពីតម្លៃជាក់ស្តែង">ដាក់ពិន្ទុ</button>`
								: ''
						}
          </div>
        </div>
        <div>
          <label class="input-group-label">កំណត់ចំណាំ / មូលហេតុ</label>
          <input
            type="text"
            class="ind-note-input"
            data-uid="${escapeHtml(item.uid)}"
            value="${escapeHtml(rec.note ?? '')}"
            placeholder="កំណត់ត្រាផ្ទៃក្នុងសាលារៀន..."
          />
        </div>
      </div>

      <div class="card-evidence-bar">
        <div class="card-evidence-chips">${docsChipsHtml}</div>
        <button class="secondary-button compact-btn upload-ind-doc-btn" data-uid="${escapeHtml(item.uid)}" data-folder-no="${item.folderNo}" type="button">
          📎 ផ្ទុក PDF / ឯកសារ
        </button>
      </div>
    </article>`;
}

function bindIndicatorCardEvents() {
	$$('.jump-folder-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			openFolderInStudio(Number(btn.dataset.folderNo), '');
		});
	});

	$$('.toggle-methods-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			const uid = btn.dataset.uid;
			if (openMethods.has(uid)) openMethods.delete(uid);
			else openMethods.add(uid);
			renderIndicatorCards();
		});
	});

	$$('.toggle-formula-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			const uid = btn.dataset.uid;
			if (openFormulas.has(uid)) openFormulas.delete(uid);
			else openFormulas.add(uid);
			renderIndicatorCards();
		});
	});

	$$('.level-option').forEach((btn) => {
		btn.addEventListener('click', () => {
			const uid = btn.dataset.uid;
			const score = Number(btn.dataset.score);
			const prev = getAssessment(uid);
			state.assessments[uid] = { ...prev, score, updatedAt: new Date().toISOString() };
			saveState();
			const ind = indicators.find((x) => x.uid === uid);
			logActivity('check', `វាយតម្លៃសូចនាករ ${ind?.id || ''}`, `បានដាក់ពិន្ទុ ${score}/5 • ${ind?.title || ''}`);
			renderOverview();
			renderAssessmentView();
			renderOfficialReport();
		});
	});

	$$('.actual-value-input').forEach((inp) => {
		inp.addEventListener('change', () => {
			const uid = inp.dataset.uid;
			const prev = getAssessment(uid);
			const item = indicators.find((x) => x.uid === uid);
			const suggested = item ? suggestScoreFromValue(item, inp.value) : null;
			state.assessments[uid] = {
				...prev,
				actualValue: inp.value.trim(),
				score: suggested ?? prev.score,
				updatedAt: new Date().toISOString(),
			};
			saveState();
			renderOverview();
			renderAssessmentView();
			renderOfficialReport();
			if (suggested) {
				showToast(`សូចនាករ ${item.id}៖ បានគណនាស្វ័យប្រវត្តិជា ពិន្ទុ ${suggested}/5`);
			}
		});
	});

	$$('.auto-score-actual-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			const uid = btn.dataset.uid;
			const item = indicators.find((x) => x.uid === uid);
			const input = $(`.actual-value-input[data-uid="${CSS.escape(uid)}"]`);
			if (!item || !input) return;
			const suggested = suggestScoreFromValue(item, input.value);
			if (suggested === null) {
				showToast('សូមបញ្ចូលតម្លៃជាលេខជាមុនសិន។', true);
				return;
			}
			const prev = getAssessment(uid);
			state.assessments[uid] = {
				...prev,
				actualValue: input.value.trim(),
				score: suggested,
				updatedAt: new Date().toISOString(),
			};
			saveState();
			renderOverview();
			renderAssessmentView();
			renderOfficialReport();
			showToast(`សូចនាករ ${item.id}៖ ទទួលបានពិន្ទុ ${suggested}/5`);
		});
	});

	$$('.ind-note-input').forEach((inp) => {
		inp.addEventListener('change', () => {
			const uid = inp.dataset.uid;
			const prev = getAssessment(uid);
			state.assessments[uid] = { ...prev, note: inp.value.trim(), updatedAt: new Date().toISOString() };
			saveState();
		});
	});

	const handleCalcLive = (uid) => {
		const item = indicators.find((x) => x.uid === uid);
		if (!item) return;
		const numInp = $(`.calc-num-input[data-uid="${CSS.escape(uid)}"]`);
		const denInp = $(`.calc-den-input[data-uid="${CSS.escape(uid)}"]`);
		const numStr = numInp ? numInp.value : '';
		const denStr = denInp ? denInp.value : '';
		const prev = getAssessment(uid);
		const val = calculateFormulaValue(item, parseNum(numStr), parseNum(denStr));
		state.assessments[uid] = {
			...prev,
			numerator: numStr,
			denominator: denStr,
			actualValue: val !== null ? String(val) : prev.actualValue,
			updatedAt: new Date().toISOString(),
		};
		saveState();
		const previewEl = $(`.calc-live-preview[data-uid="${CSS.escape(uid)}"]`);
		if (previewEl) {
			previewEl.textContent =
				val !== null ? `${val}${item.formula?.unit === '%' ? '%' : ` ${item.formula?.unit || ''}`}` : 'សូមបញ្ចូលតួលេខត្រឹមត្រូវ';
		}
		const actualEl = $(`.actual-value-input[data-uid="${CSS.escape(uid)}"]`);
		if (actualEl && val !== null) actualEl.value = String(val);
	};

	$$('.calc-num-input, .calc-den-input').forEach((inp) => {
		inp.addEventListener('input', () => handleCalcLive(inp.dataset.uid));
	});

	$$('.apply-calc-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			const uid = btn.dataset.uid;
			const item = indicators.find((x) => x.uid === uid);
			if (!item) return;
			handleCalcLive(uid);
			const rec = getAssessment(uid);
			const suggested = suggestScoreFromValue(item, rec.actualValue);
			if (suggested === null) {
				showToast('សូមបញ្ចូលភាគយក និងភាគបែងជាលេខត្រឹមត្រូវជាមុនសិន។', true);
				return;
			}
			state.assessments[uid] = { ...rec, score: suggested, updatedAt: new Date().toISOString() };
			saveState();
			logActivity('check', `គណនារូបមន្តសូចនាករ ${item.id}`, `តម្លៃជាក់ស្តែង ${rec.actualValue} → ពិន្ទុ ${suggested}/5`);
			renderOverview();
			renderAssessmentView();
			renderOfficialReport();
			showToast(`បានគណនា ${item.id} = ${rec.actualValue} → ពិន្ទុ ${suggested}/5`);
		});
	});

	$$('.ai-for-ind-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			openFolderInStudio(Number(btn.dataset.folderNo), btn.dataset.uid);
		});
	});

	$$('.upload-ind-doc-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			pendingUploadTarget = {
				folderNo: Number(btn.dataset.folderNo),
				indicatorUid: btn.dataset.uid,
			};
			$('#fileInput').click();
		});
	});

	$$('.open-doc-chip-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			openDocumentPreviewById(btn.dataset.docId);
		});
	});
}

/* ==================== VIEW 3: 29 FOLDERS & AI STUDIO ==================== */
function openFolderInStudio(folderNo, indicatorUid = '') {
	activeFolderNo = folderNo || 1;
	activeFolderScope = 'all';
	switchView('documents');
	renderDocumentsView(indicatorUid);
	switchAITab('generate');
}

function renderDocumentsView(preselectUid = '') {
	renderFolderTree();
	renderActiveFolderHeader(preselectUid);
	populateStudioIndicatorSelects(preselectUid);
	renderFolderDocsList();
}

function renderFolderTree() {
	const q = $('#folderSearchInput').value.trim().toLowerCase();
	const filtered = folders.filter((f) => {
		if (activeFolderScope !== 'all' && Number(f.standardIndex) !== Number(activeFolderScope)) return false;
		if (q) {
			const hay = `${f.folderNo} ${f.name} ${f.standard}`.toLowerCase();
			if (!hay.includes(q)) return false;
		}
		return true;
	});

	$('#folderTreeList').innerHTML = filtered
		.map((f) => {
			const count = state.documents.filter((d) => Number(d.folderNo) === f.folderNo).length;
			const isDossier = f.type === 'submission_dossier';
			return `
        <button class="folder-item-btn ${f.folderNo === activeFolderNo ? 'active' : ''} ${isDossier ? 'dossier' : ''}" data-folder-no="${f.folderNo}" type="button">
          <span class="folder-no-badge">${String(f.folderNo).padStart(2, '0')}</span>
          <span class="folder-item-text">
            <strong>${escapeHtml(f.shortName || f.name)}</strong>
            <span>${escapeHtml(f.standard)}</span>
          </span>
          <span class="folder-count-badge ${count ? '' : 'empty'}">${count}</span>
        </button>`;
		})
		.join('');

	$$('.folder-item-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			activeFolderNo = Number(btn.dataset.folderNo);
			showAllArchiveDocs = false;
			renderDocumentsView();
		});
	});
}

function renderActiveFolderHeader(preselectUid = '') {
	const folder = folders.find((f) => f.folderNo === activeFolderNo);
	if (!folder) return;
	const folderIndicators = indicators.filter((i) => i.folderNo === folder.folderNo);
	const docsCount = state.documents.filter((d) => Number(d.folderNo) === folder.folderNo).length;

	$('#activeFolderHeader').innerHTML = `
    <div class="active-folder-top">
      <div>
        <p class="eyebrow">ថតទី ${folder.folderNo} / ២៩ • ${escapeHtml(folder.standard)}</p>
        <h2>${escapeHtml(folder.name)}</h2>
      </div>
      <span class="completion-tag ${docsCount ? '' : 'pending'}">${docsCount} ឯកសារក្នុងថត</span>
    </div>
    ${
			folderIndicators.length
				? `<div class="indicator-chips-row">
            ${folderIndicators
							.map(
								(ind) => `
                <button class="ind-chip-btn ${(preselectUid || $('#aiIndicatorSelect')?.value) === ind.uid ? 'active' : ''}" data-uid="${escapeHtml(ind.uid)}" type="button">
                  ${escapeHtml(ind.id)} — ${escapeHtml(ind.title.slice(0, 48))}${ind.title.length > 48 ? '...' : ''}
                </button>`
							)
							.join('')}
          </div>`
				: `<ul class="folder-suggested-list">
            ${(folder.suggestedDocs || []).map((d) => `<li>${escapeHtml(d)}</li>`).join('')}
          </ul>`
		}`;

	$$('.ind-chip-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			const uid = btn.dataset.uid;
			$('#aiIndicatorSelect').value = uid;
			$('#docTargetIndicatorSelect').value = uid;
			$$('.ind-chip-btn').forEach((b) => b.classList.toggle('active', b === btn));
			updateSelectedIndicatorContext();
		});
	});
}

function populateStudioIndicatorSelects(preselectUid = '') {
	const folder = folders.find((f) => f.folderNo === activeFolderNo);
	const folderIndicators = indicators.filter((i) => i.folderNo === activeFolderNo);

	const optionsHtml =
		(folder?.type === 'submission_dossier'
			? `<option value="">ទូទៅសម្រាប់ថតទី ${activeFolderNo} (សំណុំឯកសារស្នើសុំ)</option>`
			: '') +
		(folderIndicators.length ? folderIndicators : indicators)
			.map((i) => `<option value="${escapeHtml(i.uid)}">[ស${i.standardIndex} • ${escapeHtml(i.id)}] ${escapeHtml(i.title)}</option>`)
			.join('');

	$('#aiIndicatorSelect').innerHTML = optionsHtml;
	$('#docTargetIndicatorSelect').innerHTML =
		`<option value="">ភ្ជាប់ទូទៅក្នុងថតទី ${activeFolderNo}</option>` +
		(folderIndicators.length ? folderIndicators : indicators)
			.map((i) => `<option value="${escapeHtml(i.uid)}">[${escapeHtml(i.id)}] ${escapeHtml(i.title)}</option>`)
			.join('');

	if (preselectUid && [...$('#aiIndicatorSelect').options].some((o) => o.value === preselectUid)) {
		$('#aiIndicatorSelect').value = preselectUid;
		$('#docTargetIndicatorSelect').value = preselectUid;
	} else if (folderIndicators.length) {
		$('#aiIndicatorSelect').value = folderIndicators[0].uid;
		$('#docTargetIndicatorSelect').value = folderIndicators[0].uid;
	}

	if (activeFolderNo === 27) {
		$('#aiDocTypeSelect').value = 'ពាក្យស្នើសុំវាយតម្លៃសាលាគំរូ';
	} else if (activeFolderNo === 28) {
		$('#aiDocTypeSelect').value = 'ដីកាសម្រេចទទួលស្គាល់ គ.គ.ស.';
	}

	updateSelectedIndicatorContext();
}

function updateSelectedIndicatorContext() {
	const uid = $('#aiIndicatorSelect').value;
	const ind = indicators.find((i) => i.uid === uid);
	const box = $('#aiSelectedIndicatorContext');
	if (!ind) {
		const folder = folders.find((f) => f.folderNo === activeFolderNo);
		box.innerHTML = `<strong>ឯកសារសំណុំដាក់ស្នើ (ថតទី ${activeFolderNo})៖</strong> ${(folder?.suggestedDocs || []).map(escapeHtml).join(' • ')}`;
		return;
	}
	const rec = getAssessment(ind.uid);
	box.innerHTML = `
    <strong>មធ្យោបាយផ្ទៀងផ្ទាត់ (${escapeHtml(ind.id)})៖</strong>
    <span>${escapeHtml((ind.methodsList || []).join(' • '))}</span>
    ${
			rec.score || rec.actualValue
				? `<div style="margin-top:4px;color:#197d76;font-weight:600;">ទិន្នន័យសាលាបច្ចុប្បន្ន៖ តម្លៃជាក់ស្តែង ${escapeHtml(rec.actualValue || '—')} • ពិន្ទុ ${rec.score || '—'}/5</div>`
				: ''
		}`;
}

function switchAITab(tabName) {
	$$('#aiStudioTabs .ai-tab').forEach((t) => t.classList.toggle('active', t.dataset.aiTab === tabName));
	$('#aiTabGenerate').classList.toggle('active', tabName === 'generate');
	$('#aiTabSearch').classList.toggle('active', tabName === 'search');
	$('#aiTabEditor').classList.toggle('active', tabName === 'editor');
}

async function runSearchTemplates() {
	const btn = $('#runSearchTemplatesBtn');
	const query = $('#aiSearchQueryInput').value.trim();
	const folder = folders.find((f) => f.folderNo === activeFolderNo);
	const indicator = indicators.find((i) => i.uid === $('#aiIndicatorSelect').value) || null;

	btn.disabled = true;
	const origText = btn.textContent;
	btn.textContent = 'កំពុងស្វែងរក...';

	try {
		const res = await fetch('/api/ai/search-templates', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				query,
				indicator,
				folder,
				schoolProfile: state.schoolProfile,
			}),
		});
		const data = await res.json();
		if (!res.ok) throw new Error(data.error || 'មិនអាចស្វែងរកបានទេ');

		lastSearchAnswer = data.answer || '';
		$('#aiSearchResultBox').hidden = false;
		$('#aiSearchAnswerText').textContent = lastSearchAnswer || 'មិនមានទិន្នន័យបង្ហាញទេ។';
		renderCitations('#aiSearchCitations', data.citations || []);
		logActivity('edit', `AI ស្វែងរកអនឡាញ (ថត ${activeFolderNo})`, query || folder?.shortName || '');
	} catch (err) {
		showToast(err.message, true);
	} finally {
		btn.disabled = false;
		btn.textContent = origText;
	}
}

async function runGenerateEvidence() {
	const btn = $('#runGenerateDocBtn');
	const folder = folders.find((f) => f.folderNo === activeFolderNo);
	const uid = $('#aiIndicatorSelect').value;
	const indicator = indicators.find((i) => i.uid === uid) || null;
	const docType = $('#aiDocTypeSelect').value;
	const customPrompt = $('#aiCustomPrompt').value.trim();
	const useWebSearch = $('#aiUseWebSearchCheckbox').checked;
	const assessmentData = indicator ? getAssessment(indicator.uid) : {};

	btn.disabled = true;
	const origText = btn.textContent;
	btn.textContent = '✨ កំពុងស្វែងរក និងសរសេរ...';

	try {
		const res = await fetch('/api/ai/generate-evidence', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				docType,
				indicator,
				folder,
				schoolProfile: state.schoolProfile,
				assessmentData,
				customPrompt,
				useWebSearch,
			}),
		});
		const data = await res.json();
		if (!res.ok) throw new Error(data.error || 'មិនអាចផលិតឯកសារបានទេ');

		editingDocId = null;
		lastBeforeSpellcheck = null;
		$('#undoSpellcheckBtn').hidden = true;
		$('#spellcheckFeedbackBox').hidden = true;

		$('#docTitleInput').value = data.title || `${docType} (ថតទី ${activeFolderNo})`;
		$('#docTargetIndicatorSelect').value = uid || '';
		$('#docContentInput').value = data.content || '';
		lastEditorCitations = data.citations || [];
		renderCitations('#editorCitationsBox', lastEditorCitations);

		switchAITab('editor');
		logActivity('edit', `AI ផលិត៖ ${$('#docTitleInput').value}`, `ថតទី ${activeFolderNo} • ${folder?.shortName || ''}`);
		showToast('AI បានផលិតឯកសាររួចរាល់! សូមពិនិត្យ រួចចុច "រក្សាទុកចូលថត"។');
	} catch (err) {
		showToast(err.message, true);
	} finally {
		btn.disabled = false;
		btn.textContent = origText;
	}
}

async function runSpellcheck() {
	const text = $('#docContentInput').value;
	if (!text.trim()) {
		showToast('សូមមានអត្ថបទក្នុងប្រអប់និពន្ធជាមុនសិន។', true);
		return;
	}
	const btn = $('#runSpellcheckBtn');
	btn.disabled = true;
	const origText = btn.textContent;
	btn.textContent = 'កំពុងពិនិត្យអក្ខរាវិរុទ្ធ...';

	try {
		const res = await fetch('/api/ai/spellcheck', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				text,
				context: $('#docTitleInput').value || 'ឯកសារផ្លូវការសាលាបឋមសិក្សាគំរូ MoEYS',
			}),
		});
		const data = await res.json();
		if (!res.ok) throw new Error(data.error || 'មិនអាចពិនិត្យអក្ខរាវិរុទ្ធបានទេ');

		lastBeforeSpellcheck = text;
		$('#docContentInput').value = data.correctedText || text;
		$('#undoSpellcheckBtn').hidden = false;

		const issues = Array.isArray(data.issues) ? data.issues : [];
		const box = $('#spellcheckFeedbackBox');
		box.hidden = false;
		box.innerHTML = `
      <strong>✓ លទ្ធផលពិនិត្យអក្ខរាវិរុទ្ធ និងសម្រួលឃ្លារដ្ឋបាល៖</strong>
      <p style="margin:4px 0;">${escapeHtml(data.summary || 'បានកែតម្រូវរួចរាល់។')}</p>
      ${
				issues.length
					? `<ul>${issues
							.slice(0, 10)
							.map(
								(iss) =>
									`<li><del>${escapeHtml(iss.original)}</del> → <strong>${escapeHtml(iss.suggestion)}</strong> (${escapeHtml(iss.reason)})</li>`
							)
							.join('')}</ul>`
					: '<span>អក្ខរាវិរុទ្ធត្រឹមត្រូវល្អហើយ។</span>'
			}`;

		logActivity('edit', 'បានពិនិត្យអក្ខរាវិរុទ្ធខ្មែរ', $('#docTitleInput').value || `ថតទី ${activeFolderNo}`);
		showToast('បានកែតម្រូវអក្ខរាវិរុទ្ធខ្មែររួចរាល់!');
	} catch (err) {
		showToast(err.message, true);
	} finally {
		btn.disabled = false;
		btn.textContent = origText;
	}
}

function renderCitations(selector, citations) {
	const box = $(selector);
	if (!box) return;
	if (!citations || !citations.length) {
		box.innerHTML = '';
		return;
	}
	box.innerHTML =
		'<div style="font-size:11.5px;font-weight:700;color:#4a6164;">ប្រភពយោងពី Google Search៖</div>' +
		citations
			.map(
				(c) => `
        <a class="citation-link" href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">
          <span>🔗 ${escapeHtml(c.title || c.url)}</span>
          <span>បើកតំណ ↗</span>
        </a>`
			)
			.join('');
}

function saveEditorDocToFolder() {
	const title = $('#docTitleInput').value.trim();
	const content = $('#docContentInput').value.trim();
	const indicatorUid = $('#docTargetIndicatorSelect').value;
	if (!title || !content) {
		showToast('សូមបញ្ចូលចំណងជើង និងខ្លឹមសារឯកសារជាមុនសិន។', true);
		return;
	}

	const folder = folders.find((f) => f.folderNo === activeFolderNo);
	const now = new Date().toISOString();

	if (editingDocId) {
		const idx = state.documents.findIndex((d) => d.id === editingDocId);
		if (idx !== -1) {
			state.documents[idx] = {
				...state.documents[idx],
				title,
				content,
				folderNo: activeFolderNo,
				indicatorUid,
				citations: lastEditorCitations,
				updatedAt: now,
			};
		}
	} else {
		const doc = {
			id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
			folderNo: activeFolderNo,
			indicatorUid,
			title,
			docType: $('#aiDocTypeSelect').value || 'ឯកសារផ្លូវការ',
			sourceType: 'ai',
			content,
			citations: lastEditorCitations,
			createdAt: now,
			updatedAt: now,
		};
		state.documents.unshift(doc);
		editingDocId = doc.id;
	}

	if (saveState()) {
		logActivity('upload', `រក្សាទុក៖ ${title}`, `ថតទី ${activeFolderNo} • ${folder?.shortName || ''}`);
		renderOverview();
		renderAssessmentView();
		renderDocumentsView(indicatorUid);
		renderOfficialReport();
		showToast(`បានរក្សាទុកឯកសារចូល "ថតទី ${activeFolderNo}" រួចរាល់!`);
	}
}

function handleFileUpload(files) {
	if (!files || !files.length) return;
	const targetFolderNo = pendingUploadTarget.folderNo || activeFolderNo;
	const targetUid = pendingUploadTarget.indicatorUid || '';
	let added = 0;

	[...files].forEach((file) => {
		const docId = `file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
		const isSmall = file.size <= 350 * 1024;
		const finishAdd = (dataUrl = '') => {
			if (!isSmall) {
				sessionFileUrls.set(docId, URL.createObjectURL(file));
			}
			state.documents.unshift({
				id: docId,
				folderNo: targetFolderNo,
				indicatorUid: targetUid,
				title: file.name,
				docType: 'ឯកសារភ្ជាប់',
				sourceType: 'upload',
				fileName: file.name,
				fileSize: file.size,
				mimeType: file.type,
				dataUrl,
				content: `ឯកសារភ្ជាប់៖ ${file.name} (${Math.round(file.size / 1024)} KB)`,
				createdAt: new Date().toISOString(),
				updatedAt: new Date().toISOString(),
			});
			added += 1;
			if (added === files.length) {
				saveState();
				logActivity('upload', `ផ្ទុកឯកសារ ${added} ច្បាប់`, `ថតទី ${targetFolderNo}`);
				renderOverview();
				renderAssessmentView();
				renderDocumentsView(targetUid);
				renderOfficialReport();
				showToast(`បានផ្ទុកឯកសារ ${added} ចូលថតទី ${targetFolderNo} រួចរាល់!`);
			}
		};

		if (isSmall) {
			const reader = new FileReader();
			reader.onload = () => finishAdd(typeof reader.result === 'string' ? reader.result : '');
			reader.onerror = () => finishAdd('');
			reader.readAsDataURL(file);
		} else {
			finishAdd('');
		}
	});
}

function renderFolderDocsList() {
	const listEl = $('#folderDocsList');
	const docs = showAllArchiveDocs
		? state.documents
		: state.documents.filter((d) => Number(d.folderNo) === activeFolderNo);

	$('#folderDocsHeading').textContent = showAllArchiveDocs
		? `បណ្ណសារឯកសារទាំង ២៩ ថត (${docs.length})`
		: `ឯកសារក្នុងថតទី ${activeFolderNo} (${docs.length})`;
	$('#viewAllArchiveToggleBtn').textContent = showAllArchiveDocs
		? `មើលតែថតទី ${activeFolderNo}`
		: 'មើលឯកសារទាំង ២៩ ថត';

	if (!docs.length) {
		listEl.innerHTML = `<div class="empty-small">មិនទាន់មានឯកសារក្នុងថតនេះទេ។ សូមប្រើ "AI ផលិតឯកសារ" ឬ "ផ្ទុកឯកសារ" ខាងលើ។</div>`;
		return;
	}

	listEl.innerHTML = docs
		.map((doc) => {
			const ind = indicators.find((i) => i.uid === doc.indicatorUid);
			const badge = doc.sourceType === 'ai' ? '✨ AI ផលិត' : '📎 ឯកសារផ្ទុក';
			return `
        <div class="folder-doc-card">
          <div class="folder-doc-info">
            <strong>${escapeHtml(doc.title)}</strong>
            <span>${badge} • ថតទី ${doc.folderNo}${ind ? ` • សូចនាករ ${escapeHtml(ind.id)}` : ''} • ${formatTimeAgo(doc.updatedAt || doc.createdAt)}</span>
          </div>
          <div class="folder-doc-actions">
            ${
							doc.sourceType === 'ai'
								? `<button class="secondary-button compact-btn doc-edit-btn" data-doc-id="${escapeHtml(doc.id)}" type="button">✎ កែក្នុង AI Editor</button>`
								: ''
						}
            <button class="secondary-button compact-btn doc-preview-btn" data-doc-id="${escapeHtml(doc.id)}" type="button">👁 មើល / បោះពុម្ព</button>
            <button class="secondary-button compact-btn doc-download-btn" data-doc-id="${escapeHtml(doc.id)}" type="button">⬇ ទាញយក</button>
            <button class="secondary-button compact-btn doc-delete-btn" data-doc-id="${escapeHtml(doc.id)}" type="button" style="color:#b84545;">✕</button>
          </div>
        </div>`;
		})
		.join('');

	$$('.doc-edit-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			const doc = state.documents.find((d) => d.id === btn.dataset.docId);
			if (!doc) return;
			activeFolderNo = Number(doc.folderNo);
			editingDocId = doc.id;
			renderDocumentsView(doc.indicatorUid || '');
			$('#docTitleInput').value = doc.title;
			$('#docTargetIndicatorSelect').value = doc.indicatorUid || '';
			$('#docContentInput').value = doc.content || '';
			lastEditorCitations = doc.citations || [];
			renderCitations('#editorCitationsBox', lastEditorCitations);
			switchAITab('editor');
		});
	});

	$$('.doc-preview-btn').forEach((btn) => {
		btn.addEventListener('click', () => openDocumentPreviewById(btn.dataset.docId));
	});

	$$('.doc-download-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			const doc = state.documents.find((d) => d.id === btn.dataset.docId);
			if (!doc) return;
			if (doc.sourceType === 'upload') {
				const href = doc.dataUrl || sessionFileUrls.get(doc.id);
				if (!href) {
					showToast('ឯកសារនេះមានទំហំធំ និងត្រូវបានផ្ទុកក្នុងវគ្គមុន។ សូមផ្ទុកម្តងទៀតដើម្បីទាញយក។', true);
					return;
				}
				const a = document.createElement('a');
				a.href = href;
				a.download = doc.fileName || doc.title;
				a.click();
			} else {
				downloadWordDoc(doc.title, doc.content);
			}
		});
	});

	$$('.doc-delete-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			const id = btn.dataset.docId;
			state.documents = state.documents.filter((d) => d.id !== id);
			if (editingDocId === id) editingDocId = null;
			saveState();
			renderOverview();
			renderAssessmentView();
			renderDocumentsView();
			renderOfficialReport();
			showToast('បានលុបឯកសារចេញពីថតរួចរាល់។');
		});
	});
}

function downloadWordDoc(title, content) {
	const html = `<!DOCTYPE html><html lang="km"><head><meta charset="utf-8"><title>${escapeHtml(
		title
	)}</title><style>body{font-family:'Khmer OS Siemreap','Kantumruy Pro',Arial,sans-serif;font-size:13pt;line-height:1.8;margin:2cm;white-space:pre-wrap;}</style></head><body>${escapeHtml(
		content
	)}</body></html>`;
	const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
	const a = document.createElement('a');
	a.href = URL.createObjectURL(blob);
	a.download = `${(title || 'model-school-document').replace(/[^\w\u1780-\u17FF\- ]+/g, '_')}.doc`;
	a.click();
}

function openDocumentPreviewById(docId) {
	const doc = state.documents.find((d) => d.id === docId);
	if (!doc) return;
	if (doc.sourceType === 'upload') {
		const url = doc.dataUrl || sessionFileUrls.get(doc.id);
		$('#previewDocMeta').textContent = `ថតទី ${doc.folderNo} • ឯកសារភ្ជាប់`;
		$('#previewDocHeading').textContent = doc.title;
		if (url && (doc.mimeType || '').startsWith('image/')) {
			$('#docPreviewPaper').innerHTML = `<img src="${url}" alt="${escapeHtml(doc.title)}" style="max-width:100%;border-radius:8px;" />`;
		} else if (url && doc.mimeType === 'application/pdf') {
			$('#docPreviewPaper').innerHTML = `<iframe src="${url}" style="width:100%;height:62vh;border:0;"></iframe>`;
		} else {
			$('#docPreviewPaper').textContent = doc.content || doc.title;
		}
		$('#previewDownloadWordBtn').onclick = () => {
			if (!url) {
				showToast('ឯកសារនេះត្រូវការផ្ទុកឡើងវិញសម្រាប់ការទាញយក។', true);
				return;
			}
			const a = document.createElement('a');
			a.href = url;
			a.download = doc.fileName || doc.title;
			a.click();
		};
	} else {
		openDocumentPreviewText(doc.title, doc.content, `ថតទី ${doc.folderNo}`);
	}
	$('#docPreviewBackdrop').hidden = false;
}

function openDocumentPreviewText(title, content, metaLabel = 'ឯកសារផ្លូវការ') {
	$('#previewDocMeta').textContent = metaLabel;
	$('#previewDocHeading').textContent = title || 'ឯកសារផ្លូវការ';
	$('#docPreviewPaper').textContent = content || '';
	$('#previewDownloadWordBtn').onclick = () => downloadWordDoc(title, content);
	$('#docPreviewBackdrop').hidden = false;
}

/* ==================== VIEW 4: OFFICIAL APPENDIX II & III REPORT ==================== */
function renderOfficialReport() {
	const p = state.schoolProfile;
	const stats = getOverallStats();
	const n = state.reportNarrative;

	$('#officialReportContainer').innerHTML = `
    <div class="official-letterhead">
      <h2>ព្រះរាជាណាចក្រកម្ពុជា</h2>
      <p>ជាតិ សាសនា ព្រះមហាក្សត្រ</p>
      <hr style="width:140px;border:0;border-top:1px solid #8ea3a6;margin:8px auto;" />
      <h2 style="margin-top:8px;">របាយការណ៍លទ្ធផលស្វ័យរង្វាយតម្លៃស្តង់ដាសាលាបឋមសិក្សាគំរូ (ឧបសម្ព័ន្ធទី២ និងទី៣)</h2>
      <p>ឆ្នាំសិក្សា ${escapeHtml(p.academicYear || '2026-2027')}</p>
    </div>

    <table class="report-table">
      <tbody>
        <tr>
          <th style="width:20%;">ឈ្មោះសាលាបឋមសិក្សា</th>
          <td style="width:30%;">${escapeHtml(p.schoolName)}</td>
          <th style="width:20%;">លេខកូដសាលា</th>
          <td style="width:30%;">${escapeHtml(p.schoolCode || '—')}</td>
        </tr>
        <tr>
          <th>ទីតាំងភូមិសាស្ត្រ</th>
          <td>${escapeHtml([p.commune, p.district, p.province].filter(Boolean).join(', ') || '—')}</td>
          <th>នាយក/នាយិកាសាលា</th>
          <td>${escapeHtml(p.principalName || '—')} (${escapeHtml(p.principalPhone || '—')})</td>
        </tr>
      </tbody>
    </table>

    <div class="report-verdict-banner ${stats.passed ? '' : 'not-yet'}">
      <div>
        <strong>លទ្ធផលសរុបរួម (៧០ សូចនាកររង)៖ ${stats.totalScore} / ${MAX_SCORE} ពិន្ទុ (${stats.overallPercent}%)</strong>
        <div style="font-size:12px;color:#4f6164;">
          លក្ខខណ្ឌជាប់ស្តង់ដាសាលារៀនគំរូ៖ យ៉ាងតិច ៧០% (២៤៥ ពិន្ទុ) • ភស្តុតាងគ្របដណ្តប់ ${stats.coveredFolders}/២៩ ថត (${state.documents.length} ឯកសារ)
        </div>
      </div>
      <span class="completion-tag ${stats.passed ? '' : 'pending'}">
        ${stats.passed ? '✓ ជាប់ស្តង់ដាសាលាគំរូ' : '• មិនទាន់គ្រប់ ២៤៥ ពិន្ទុ'}
      </span>
    </div>

    <h3>១. សេចក្តីសង្ខេបពិន្ទុតាមស្តង់ដាទាំង ៥</h3>
    <table class="report-table">
      <thead>
        <tr>
          <th>ស្តង់ដា</th>
          <th>ចំនួនសូចនាកររង</th>
          <th>បានវាយតម្លៃ</th>
          <th>ពិន្ទុទទួលបាន</th>
          <th>ពិន្ទុអតិបរមា</th>
          <th>ភាគរយ</th>
        </tr>
      </thead>
      <tbody>
        ${stats.byStd
					.map(
						(s) => `
          <tr>
            <td><strong>${escapeHtml(s.standard)}</strong></td>
            <td>${s.total}</td>
            <td>${s.completed} / ${s.total}</td>
            <td><strong>${s.score}</strong></td>
            <td>${s.maxScore}</td>
            <td>${s.percent}%</td>
          </tr>`
					)
					.join('')}
        <tr>
          <th>សរុបរួម</th>
          <th>${indicators.length}</th>
          <th>${stats.completed} / ${indicators.length}</th>
          <th>${stats.totalScore}</th>
          <th>${MAX_SCORE}</th>
          <th>${stats.overallPercent}%</th>
        </tr>
      </tbody>
    </table>

    <h3>២. ការវិភាគគុណភាព (ឧបសម្ព័ន្ធទី៣)</h3>
    <div class="narrative-grid">
      <div class="narrative-card">
        <label for="narStrengths">ចំណុចខ្លាំង</label>
        <textarea id="narStrengths" rows="4" placeholder="ចុច 'AI សរសេរការវិភាគលទ្ធផល' ឬសរសេរដោយខ្លួនឯង...">${escapeHtml(n.strengths)}</textarea>
      </div>
      <div class="narrative-card">
        <label for="narWeaknesses">ចំណុចខ្វះខាត និងបញ្ហាប្រឈម</label>
        <textarea id="narWeaknesses" rows="4" placeholder="ចំណុចដែលត្រូវកែលម្អ...">${escapeHtml(n.weaknesses)}</textarea>
      </div>
      <div class="narrative-card">
        <label for="narRecommendations">អនុសាសន៍ និងផែនការកែលម្អ</label>
        <textarea id="narRecommendations" rows="4" placeholder="វិធានការបន្ត...">${escapeHtml(n.recommendations)}</textarea>
      </div>
      <div class="narrative-card">
        <label for="narConclusion">សេចក្តីសន្និដ្ឋាន</label>
        <textarea id="narConclusion" rows="4" placeholder="សេចក្តីសន្និដ្ឋានរួម...">${escapeHtml(n.conclusion)}</textarea>
      </div>
    </div>

    <h3>៣. តារាងពិន្ទុលម្អិតទាំង ៧០ សូចនាកររង</h3>
    <table class="report-table">
      <thead>
        <tr>
          <th style="width:60px;">លេខ</th>
          <th>សូចនាកររង</th>
          <th style="width:75px;">ថត</th>
          <th style="width:110px;">តម្លៃជាក់ស្តែង</th>
          <th style="width:75px;">ពិន្ទុ</th>
          <th style="width:85px;">ភស្តុតាង</th>
        </tr>
      </thead>
      <tbody>
        ${indicators
					.map((item) => {
						const rec = getAssessment(item.uid);
						const docCount = state.documents.filter((d) => d.indicatorUid === item.uid).length;
						return `
              <tr>
                <td>${escapeHtml(item.id)}</td>
                <td>${escapeHtml(item.title)}</td>
                <td>ថត ${item.folderNo}</td>
                <td>${escapeHtml(rec.actualValue || '—')}</td>
                <td><strong>${rec.score ? `${rec.score}/5` : '—'}</strong></td>
                <td>${docCount} ឯកសារ</td>
              </tr>`;
					})
					.join('')}
      </tbody>
    </table>

    <div class="signature-grid">
      <div>
        <p>បានឃើញ និងឯកភាព</p>
        <strong>ប្រធានគណៈកម្មការគ្រប់គ្រងសាលារៀន (គ.គ.ស.)</strong>
        <div style="height:56px;"></div>
        <span>ហត្ថលេខា និងឈ្មោះ</span>
      </div>
      <div>
        <p>ថ្ងៃ.................ខែ............ឆ្នាំ......... ព.ស.២៥៧..</p>
        <strong>នាយក/នាយិកាសាលា</strong>
        <div style="height:56px;"></div>
        <span>${escapeHtml(p.principalName || 'ហត្ថលេខា និងត្រា')}</span>
      </div>
    </div>`;

	const bindNar = (id, field) => {
		const el = $(id);
		if (!el) return;
		el.addEventListener('change', () => {
			state.reportNarrative[field] = el.value;
			saveState();
		});
	};
	bindNar('#narStrengths', 'strengths');
	bindNar('#narWeaknesses', 'weaknesses');
	bindNar('#narRecommendations', 'recommendations');
	bindNar('#narConclusion', 'conclusion');
}

async function generateReportNarrativeAI() {
	const btn = $('#aiNarrativeBtn');
	btn.disabled = true;
	const orig = btn.textContent;
	btn.textContent = '✨ កំពុងវិភាគលទ្ធផល...';

	try {
		const stats = getOverallStats();
		const strongIndicators = [];
		const weakIndicators = [];
		indicators.forEach((item) => {
			const s = Number(getAssessment(item.uid).score) || 0;
			if (s >= 4) strongIndicators.push({ id: item.id, title: item.title, score: s });
			else if (s === 0 || s <= 2) weakIndicators.push({ id: item.id, title: item.title, score: s });
		});

		const res = await fetch('/api/ai/report-summary', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				schoolProfile: state.schoolProfile,
				totalsByStandard: stats.byStd,
				overallScore: stats.totalScore,
				maxScore: MAX_SCORE,
				overallPercent: stats.overallPercent,
				passStatus: stats.passed ? 'ជាប់ស្តង់ដាសាលាគំរូ' : 'មិនទាន់គ្រប់លក្ខខណ្ឌ ៧០%',
				weakIndicators,
				strongIndicators,
			}),
		});
		const data = await res.json();
		if (!res.ok) throw new Error(data.error || 'មិនអាចវិភាគរបាយការណ៍បានទេ');

		state.reportNarrative = {
			strengths: data.strengths || '',
			weaknesses: data.weaknesses || '',
			recommendations: data.recommendations || '',
			conclusion: data.conclusion || '',
		};
		saveState();
		renderOfficialReport();
		logActivity('edit', 'AI សរសេរការវិភាគឧបសម្ព័ន្ធទី៣', `${stats.totalScore}/350 ពិន្ទុ`);
		showToast('AI បានសរសេរការវិភាគលទ្ធផលរួចរាល់!');
	} catch (err) {
		showToast(err.message, true);
	} finally {
		btn.disabled = false;
		btn.textContent = orig;
	}
}

/* ==================== SCHOOL PROFILE MODAL & NAVIGATION ==================== */
function openSchoolModal() {
	const p = state.schoolProfile;
	$('#inputSchoolName').value = p.schoolName || '';
	$('#inputSchoolCode').value = p.schoolCode || '';
	$('#inputProvince').value = p.province || '';
	$('#inputDistrict').value = p.district || '';
	$('#inputCommune').value = p.commune || '';
	$('#inputAcademicYear').value = p.academicYear || '2026-2027';
	$('#inputPrincipalName').value = p.principalName || '';
	$('#inputPrincipalPhone').value = p.principalPhone || '';
	$('#inputEvaluatorName').value = p.evaluatorName || '';
	$('#schoolModalBackdrop').hidden = false;
}

function saveSchoolModal() {
	state.schoolProfile = {
		schoolName: $('#inputSchoolName').value.trim() || 'សាលាបឋមសិក្សាគំរូ',
		schoolCode: $('#inputSchoolCode').value.trim(),
		province: $('#inputProvince').value.trim(),
		district: $('#inputDistrict').value.trim(),
		commune: $('#inputCommune').value.trim(),
		academicYear: $('#inputAcademicYear').value.trim() || '2026-2027',
		principalName: $('#inputPrincipalName').value.trim() || 'នាយកសាលា',
		principalPhone: $('#inputPrincipalPhone').value.trim(),
		evaluatorName: $('#inputEvaluatorName').value.trim(),
	};
	saveState();
	$('#schoolModalBackdrop').hidden = true;
	renderSchoolProfile();
	renderOverview();
	renderOfficialReport();
	logActivity('edit', 'បានធ្វើបច្ចុប្បន្នភាពព័ត៌មានសាលារៀន', state.schoolProfile.schoolName);
	showToast('បានរក្សាទុកព័ត៌មានសាលារៀនរួចរាល់!');
}

function switchView(view) {
	$$('.view').forEach((v) => v.classList.remove('active'));
	$(`#${view}View`)?.classList.add('active');
	$$('.nav-item[data-view]').forEach((item) => item.classList.toggle('active', item.dataset.view === view));
	const names = {
		overview: 'ទិដ្ឋភាពរួម',
		standards: 'ស្តង់ដាវាយតម្លៃ (៧០ សូចនាករ)',
		documents: 'ថតទាំង ២៩ និង AI ឯកសារ',
		reports: 'របាយការណ៍ផ្លូវការ',
	};
	$('#breadcrumbTitle').textContent = names[view] || 'ទិដ្ឋភាពរួម';
	if (view === 'reports') renderOfficialReport();
}

function bindGlobalEvents() {
	$$('.nav-item[data-view]').forEach((item) => {
		item.addEventListener('click', () => switchView(item.dataset.view));
	});
	$$('[data-view-link]').forEach((btn) => {
		btn.addEventListener('click', () => switchView(btn.dataset.viewLink));
	});

	$('#continueButton').addEventListener('click', () => switchView('standards'));
	$('#openStudioFromOverviewBtn').addEventListener('click', () => switchView('documents'));
	$('#goReportBannerBtn').addEventListener('click', () => switchView('reports'));
	$('#jumpWeakBtn').addEventListener('click', () => {
		activeStep = 'all';
		$('#standardFilter').value = 'all';
		$('#statusFilter').value = 'weak';
		switchView('standards');
		renderAssessmentView();
	});

	// Assessment filters & stepper
	$('#searchInput').addEventListener('input', renderIndicatorCards);
	$('#standardFilter').addEventListener('change', () => {
		const val = $('#standardFilter').value;
		activeStep = val === 'all' ? 'all' : Number(val);
		renderAssessmentView();
	});
	$('#folderWithinStepFilter').addEventListener('change', renderIndicatorCards);
	$('#statusFilter').addEventListener('change', renderIndicatorCards);

	$('#prevStepBtn').addEventListener('click', () => {
		if (activeStep !== 'all' && Number(activeStep) > 1) {
			activeStep = Number(activeStep) - 1;
			$('#standardFilter').value = String(activeStep);
			renderAssessmentView();
			window.scrollTo({ top: 0, behavior: 'smooth' });
		}
	});
	$('#nextStepBtn').addEventListener('click', () => {
		if (activeStep !== 'all' && Number(activeStep) < 5) {
			activeStep = Number(activeStep) + 1;
			$('#standardFilter').value = String(activeStep);
			renderAssessmentView();
			window.scrollTo({ top: 0, behavior: 'smooth' });
		}
	});
	$('#openFolderForStepBtn').addEventListener('click', () => {
		const firstFolder = folders.find((f) => f.standardIndex === (activeStep === 'all' ? 1 : Number(activeStep)));
		openFolderInStudio(firstFolder?.folderNo || 1, '');
	});

	// 29 Folders & AI Studio events
	$('#folderSearchInput').addEventListener('input', renderFolderTree);
	$$('#folderScopeTabs .scope-tab').forEach((tab) => {
		tab.addEventListener('click', () => {
			activeFolderScope = tab.dataset.scope;
			$$('#folderScopeTabs .scope-tab').forEach((t) => t.classList.toggle('active', t === tab));
			renderFolderTree();
		});
	});
	$$('#aiStudioTabs .ai-tab').forEach((tab) => {
		tab.addEventListener('click', () => switchAITab(tab.dataset.aiTab));
	});
	$('#aiIndicatorSelect').addEventListener('change', () => {
		$('#docTargetIndicatorSelect').value = $('#aiIndicatorSelect').value;
		updateSelectedIndicatorContext();
		renderActiveFolderHeader($('#aiIndicatorSelect').value);
	});
	$('#runSearchTemplatesBtn').addEventListener('click', runSearchTemplates);
	$$('[data-search-preset]').forEach((btn) => {
		btn.addEventListener('click', () => {
			$('#aiSearchQueryInput').value = btn.dataset.searchPreset;
			runSearchTemplates();
		});
	});
	$('#useSearchInGenBtn').addEventListener('click', () => {
		if (lastSearchAnswer) {
			$('#aiCustomPrompt').value = `ផ្អែកលើលទ្ធផលស្រាវជ្រាវ៖\n${lastSearchAnswer.slice(0, 900)}`;
		}
		switchAITab('generate');
	});
	$('#runGenerateDocBtn').addEventListener('click', runGenerateEvidence);
	$('#runSpellcheckBtn').addEventListener('click', runSpellcheck);
	$('#undoSpellcheckBtn').addEventListener('click', () => {
		if (lastBeforeSpellcheck !== null) {
			$('#docContentInput').value = lastBeforeSpellcheck;
			lastBeforeSpellcheck = null;
			$('#undoSpellcheckBtn').hidden = true;
			showToast('បានត្រឡប់អត្ថបទដើមវិញរួចរាល់។');
		}
	});
	$('#saveEditorDocBtn').addEventListener('click', saveEditorDocToFolder);
	$('#newDocInEditorBtn').addEventListener('click', () => {
		editingDocId = null;
		lastBeforeSpellcheck = null;
		lastEditorCitations = [];
		$('#undoSpellcheckBtn').hidden = true;
		$('#spellcheckFeedbackBox').hidden = true;
		$('#docTitleInput').value = '';
		$('#docContentInput').value = '';
		renderCitations('#editorCitationsBox', []);
		switchAITab('editor');
	});
	$('#previewEditorDocBtn').addEventListener('click', () => {
		openDocumentPreviewText($('#docTitleInput').value, $('#docContentInput').value, `ថតទី ${activeFolderNo}`);
	});
	$('#downloadWordDocBtn').addEventListener('click', () => {
		downloadWordDoc($('#docTitleInput').value, $('#docContentInput').value);
	});
	$('#uploadToFolderBtn').addEventListener('click', () => {
		pendingUploadTarget = { folderNo: activeFolderNo, indicatorUid: $('#aiIndicatorSelect').value || '' };
		$('#fileInput').click();
	});
	$('#viewAllArchiveToggleBtn').addEventListener('click', () => {
		showAllArchiveDocs = !showAllArchiveDocs;
		renderFolderDocsList();
	});
	$('#fileInput').addEventListener('change', (e) => {
		handleFileUpload(e.target.files);
		e.target.value = '';
	});

	// Export / Print / Backup / Restore
	$('#exportButton').addEventListener('click', () => {
		const rows = [
			['Standard', 'FolderNo', 'ID', 'Indicator', 'ActualValue', 'Score', 'Note'].join(','),
			...indicators.map((item) => {
				const rec = getAssessment(item.uid);
				return [
					`"${item.standard.replaceAll('"', '""')}"`,
					item.folderNo,
					`"${item.id}"`,
					`"${item.title.replaceAll('"', '""')}"`,
					`"${String(rec.actualValue ?? '').replaceAll('"', '""')}"`,
					rec.score ?? '',
					`"${String(rec.note ?? '').replaceAll('"', '""')}"`,
				].join(',');
			}),
		].join('\n');
		const link = document.createElement('a');
		link.href = URL.createObjectURL(new Blob(['\ufeff', rows], { type: 'text/csv;charset=utf-8' }));
		link.download = `plp-mss-2026-2027-${(state.schoolProfile.schoolCode || 'school').trim()}.csv`;
		link.click();
	});

	$('#printButton').addEventListener('click', () => {
		document.body.classList.remove('printing-doc-modal');
		window.print();
	});
	$('#aiNarrativeBtn').addEventListener('click', generateReportNarrativeAI);
	$('#backupJsonBtn').addEventListener('click', () => {
		const link = document.createElement('a');
		link.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
		link.download = `plp-mss-backup-${new Date().toISOString().slice(0, 10)}.json`;
		link.click();
		showToast('បានទាញយកឯកសារបម្រុងទុក JSON រួចរាល់!');
	});
	$('#restoreJsonBtn').addEventListener('click', () => $('#jsonRestoreInput').click());
	$('#jsonRestoreInput').addEventListener('change', (e) => {
		const file = e.target.files?.[0];
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			try {
				const parsed = JSON.parse(String(reader.result));
				if (!parsed || typeof parsed !== 'object') throw new Error('Invalid');
				state = {
					schoolProfile: { ...DEFAULT_SCHOOL_PROFILE, ...(parsed.schoolProfile || {}) },
					assessments: parsed.assessments || {},
					documents: Array.isArray(parsed.documents) ? parsed.documents : [],
					reportNarrative: parsed.reportNarrative || { strengths: '', weaknesses: '', recommendations: '', conclusion: '' },
					activities: Array.isArray(parsed.activities) ? parsed.activities : [],
				};
				saveState();
				renderSchoolProfile();
				renderOverview();
				renderAssessmentView();
				renderDocumentsView();
				renderOfficialReport();
				showToast('បានផ្ទុកទិន្នន័យបម្រុងទុក JSON ឡើងវិញដោយជោគជ័យ!');
			} catch {
				showToast('ឯកសារ JSON មិនត្រឹមត្រូវទេ។', true);
			}
		};
		reader.readAsText(file);
		e.target.value = '';
	});

	// Modals
	['openSchoolSettingsBtn', 'profileEditBtn', 'editSchoolBannerBtn', 'topSchoolYearBtn'].forEach((id) => {
		$(`#${id}`)?.addEventListener('click', openSchoolModal);
	});
	$('#schoolModalClose').addEventListener('click', () => ($('#schoolModalBackdrop').hidden = true));
	$('#cancelSchoolModal').addEventListener('click', () => ($('#schoolModalBackdrop').hidden = true));
	$('#saveSchoolModal').addEventListener('click', saveSchoolModal);

	$('#topGuideBtn').addEventListener('click', () => ($('#guideModalBackdrop').hidden = false));
	$('#guideModalClose').addEventListener('click', () => ($('#guideModalBackdrop').hidden = true));
	$('#closeGuideBtn').addEventListener('click', () => ($('#guideModalBackdrop').hidden = true));

	$('#docPreviewClose').addEventListener('click', () => {
		document.body.classList.remove('printing-doc-modal');
		$('#docPreviewBackdrop').hidden = true;
	});
	$('#previewPrintBtn').addEventListener('click', () => {
		document.body.classList.add('printing-doc-modal');
		window.print();
	});
	window.addEventListener('afterprint', () => {
		document.body.classList.remove('printing-doc-modal');
	});

	[$('#schoolModalBackdrop'), $('#docPreviewBackdrop'), $('#guideModalBackdrop')].forEach((backdrop) => {
		backdrop?.addEventListener('click', (e) => {
			if (e.target === backdrop) {
				document.body.classList.remove('printing-doc-modal');
				backdrop.hidden = true;
			}
		});
	});
}

init();
