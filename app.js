const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [
	...scope.querySelectorAll(selector),
];

let indicators = [];
let activeIndicator = null;
let selectedScore = null;

const mockStatus = [
	{ complete: true, score: 5 },
	{ complete: true, score: 4 },
	{ complete: true, score: 4 },
	{ complete: true, score: 5 },
	{ complete: false, score: 3 },
	{ complete: true, score: 4 },
	{ complete: true, score: 5 },
	{ complete: true, score: 4 },
	{ complete: false, score: 3 },
	{ complete: true, score: 4 },
	{ complete: true, score: 5 },
];

async function loadIndicators() {
	try {
		const response = await fetch('indicators.json');
		indicators = await response.json();
	} catch (error) {
		indicators = [
			{
				id: '១.១',
				standard: 'ស្តង់ដារទី១ ៖ លទ្ធផលសិក្សារបស់សិស្ស',
				category: '១. ការប្រមូលកុមារចូលរៀន',
				title: 'ភាគរយកុមារថ្នាក់ទី១ មានអាយុ ៦ឆ្នាំ បានចូលរៀនត្រឹមត្រូវតាមអាយុ',
				methods: 'សិស្សថ្នាក់ទី១ ដែលមានអាយុ៦ឆ្នាំ ឬយ៉ាងតិច ៧០ខែ',
				score: '5, 4, 3, 2, 1, 0',
			},
			{
				id: '២.១',
				standard: 'ស្តង់ដារទី១ ៖ លទ្ធផលសិក្សារបស់សិស្ស',
				category: '២. កុមាររៀនបានគង់វង្សក្នុងសាលារៀន',
				title: 'បន្ថយអត្រាបោះបង់ការសិក្សា',
				methods: 'របាយការណ៍ចំនួនសិស្សបោះបង់ការសិក្សា',
				score: '៤',
			},
			{
				id: '៣.៣',
				standard: 'ស្តង់ដារទី១ ៖ លទ្ធផលសិក្សារបស់សិស្ស',
				category: '៣. លទ្ធផលសិក្សារបស់សិស្ស',
				title: 'ភាគរយសិស្សថ្នាក់ទី៣ មានសមត្ថភាពអានតាមស្តង់ដា',
				methods: 'របាយការណ៍លទ្ធផលតេស្តល្បឿនអំណាន',
				score: '5',
			},
		];
	}
	const saved = JSON.parse(localStorage.getItem('modelSchoolScores') || '{}');
	indicators.forEach((item, index) => {
		item.savedScore =
			saved[item.id]?.score ??
			mockStatus[index % mockStatus.length].score;
		item.complete =
			saved[item.id]?.complete ??
			mockStatus[index % mockStatus.length].complete;
	});
	renderStandardCards();
	populateFilter();
	renderTable();
	updateStats();
}

function uniqueStandards() {
	return [...new Map(indicators.map((item) => [item.standard, item])).keys()];
}

function renderStandardCards() {
	const standards = uniqueStandards();
	$('#standardCards').innerHTML = standards
		.slice(0, 3)
		.map((name, index) => {
			const items = indicators.filter((item) => item.standard === name);
			const complete = items.filter((item) => item.complete).length;
			const percent = items.length
				? Math.round((complete / items.length) * 100)
				: 0;
			const shortName = name.replace('ស្តង់ដារទី', '').replace('៖ ', ' ');
			return `<button class="standard-card" data-standard="${encodeURIComponent(
				name,
			)}">
      <div class="standard-card-head"><b>${
			index + 1
		}</b><span class="trend good">${percent}%</span></div>
      <h3>${name}</h3>
      <div class="mini-progress"><i style="width:${percent}%"></i></div>
      <div class="standard-card-foot"><span>${complete}/${
				items.length
			} សូចនាករ</span><strong>${percent}%</strong></div>
    </button>`;
		})
		.join('');
	$$('.standard-card').forEach((card) =>
		card.addEventListener('click', () => {
			switchView('standards');
			$('#standardFilter').value = card.dataset.standard;
			renderTable();
		}),
	);
}

function populateFilter() {
	const select = $('#standardFilter');
	select.innerHTML =
		'<option value="all">ស្តង់ដាទាំងអស់</option>' +
		uniqueStandards()
			.map(
				(name, i) =>
					`<option value="${encodeURIComponent(name)}">ស្តង់ដាទី${
						i + 1
					}</option>`,
			)
			.join('');
}

function standardLabel(item) {
	const index = uniqueStandards().indexOf(item.standard);
	return `ស្តង់ដាទី${index + 1} • ${item.category || ''}`;
}

function renderTable() {
	const search = $('#searchInput').value.trim().toLowerCase();
	const filterValue = $('#standardFilter').value;
	const rows = indicators.filter((item) => {
		const matchesSearch =
			!search ||
			`${item.id} ${item.title} ${item.category} ${item.methods}`
				.toLowerCase()
				.includes(search);
		const matchesFilter =
			filterValue === 'all' ||
			encodeURIComponent(item.standard) === filterValue;
		return matchesSearch && matchesFilter;
	});
	$('#indicatorTable').innerHTML = rows
		.map(
			(item) => `
    <div class="indicator-row">
      <div class="row-id">${item.id}</div>
      <div class="row-title"><strong>${
			item.title
		}</strong><span>${standardLabel(item)}</span></div>
      <div class="row-method">${item.methods || '—'}</div>
      <div class="doc-status ${item.complete ? 'complete' : ''}"><i></i>${
				item.complete ? 'បានផ្ទុក' : 'រង់ចាំ'
			}</div>
      <div class="score-pill">${item.savedScore ?? '—'}</div>
      <button class="row-action" aria-label="Edit ${item.id}" data-id="${
				item.id
			}">•••</button>
    </div>
  `,
		)
		.join('');
	$$('.row-action').forEach((button) =>
		button.addEventListener('click', () => openModal(button.dataset.id)),
	);
}

function updateStats() {
	const complete = indicators.filter((item) => item.complete).length;
	$('#completedCount').textContent = `${complete} / ${indicators.length}`;
	const scores = indicators
		.map((item) => Number(item.savedScore))
		.filter(Number.isFinite);
	const average = scores.length
		? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)
		: '0.0';
	$('#averageScore').textContent = average;
	$('#documentCount').textContent = indicators.filter(
		(item) => item.complete,
	).length;
	$('#needsAttention').textContent = indicators.filter(
		(item) => !item.complete,
	).length;
	$('.ring').style.setProperty(
		'--progress',
		indicators.length
			? Math.round((complete / indicators.length) * 100)
			: 0,
	);
	$('.ring span').textContent = `${
		indicators.length ? Math.round((complete / indicators.length) * 100) : 0
	}%`;
}

function openModal(id) {
	activeIndicator = indicators.find((item) => item.id === id);
	if (!activeIndicator) return;
	$('#modalTitle').textContent = `សូចនាករ ${activeIndicator.id}`;
	$('#modalIndicator').textContent = activeIndicator.title;
	$('#noteInput').value =
		JSON.parse(localStorage.getItem('modelSchoolScores') || '{}')[id]
			?.note || '';
	selectedScore = activeIndicator.savedScore;
	$$('.score-options button').forEach((button) =>
		button.classList.toggle(
			'selected',
			Number(button.dataset.score) === Number(selectedScore),
		),
	);
	$('#modalBackdrop').hidden = false;
}

function closeModal() {
	$('#modalBackdrop').hidden = true;
	activeIndicator = null;
	selectedScore = null;
}

function saveModal() {
	if (!activeIndicator) return;
	if (selectedScore === null) selectedScore = activeIndicator.savedScore || 0;
	const saved = JSON.parse(localStorage.getItem('modelSchoolScores') || '{}');
	saved[activeIndicator.id] = {
		score: selectedScore,
		complete: true,
		note: $('#noteInput').value,
	};
	localStorage.setItem('modelSchoolScores', JSON.stringify(saved));
	activeIndicator.savedScore = selectedScore;
	activeIndicator.complete = true;
	closeModal();
	renderStandardCards();
	renderTable();
	updateStats();
}

function switchView(view) {
	$$('.view').forEach((section) => section.classList.remove('active'));
	$(`#${view}View`).classList.add('active');
	$$('.nav-item').forEach((item) =>
		item.classList.toggle('active', item.dataset.view === view),
	);
	const names = {
		overview: 'ទិដ្ឋភាពរួម',
		standards: 'ស្តង់ដាវាយតម្លៃ',
		documents: 'ឯកសារភស្តុតាង',
		reports: 'របាយការណ៍',
	};
	$('#breadcrumbTitle').textContent = names[view];
	if (view === 'standards') setTimeout(() => $('#searchInput').focus(), 50);
}

$$('.nav-item[data-view]').forEach((item) =>
	item.addEventListener('click', () => switchView(item.dataset.view)),
);
$$('[data-view-link]').forEach((button) =>
	button.addEventListener('click', () => switchView(button.dataset.viewLink)),
);
$('#continueButton').addEventListener('click', () => switchView('standards'));
$('#searchInput').addEventListener('input', renderTable);
$('#standardFilter').addEventListener('change', renderTable);
$('#modalClose').addEventListener('click', closeModal);
$('#cancelModal').addEventListener('click', closeModal);
$('#saveModal').addEventListener('click', saveModal);
$('#modalBackdrop').addEventListener('click', (event) => {
	if (event.target === event.currentTarget) closeModal();
});
$$('.score-options button').forEach((button) =>
	button.addEventListener('click', () => {
		selectedScore = Number(button.dataset.score);
		$$('.score-options button').forEach((item) =>
			item.classList.toggle('selected', item === button),
		);
	}),
);
['uploadButton', 'uploadButton2'].forEach((id) =>
	$(`#${id}`).addEventListener('click', () => $('#fileInput').click()),
);
$('#fileInput').addEventListener('change', (event) => {
	if (event.target.files.length)
		alert(`បានជ្រើសរើស ${event.target.files.length} ឯកសារ`);
});
$('#exportButton').addEventListener('click', () => {
	const csv = [
		'ID,Indicator,Score,Status',
		...indicators.map(
			(item) =>
				`"${item.id}","${item.title.replaceAll('"', '""')}",${
					item.savedScore ?? ''
				},${item.complete ? 'Complete' : 'Pending'}`,
		),
	].join('\n');
	const link = document.createElement('a');
	link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
	link.download = 'model-school-assessment.csv';
	link.click();
});
$('#printButton').addEventListener('click', () => window.print());

loadIndicators();
