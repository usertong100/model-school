import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '4mb' }));

function getAIClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    const err = new Error(
      'មិនទាន់មាន GEMINI_API_KEY នៅក្នុងប្រព័ន្ធម៉ាស៊ីនមេទេ។ សូមកំណត់ GEMINI_API_KEY នៅក្នុង Settings > Secrets ជាមុនសិន។'
    );
    err.status = 500;
    throw err;
  }
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function extractCitations(interaction) {
  const byUrl = new Map();
  for (const step of interaction?.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && !byUrl.has(ann.url)) {
              byUrl.set(ann.url, {
                url: ann.url,
                title: ann.title || ann.url,
                cited_text: ann.cited_text || '',
              });
            }
          }
        }
      }
    }
  }
  return Array.from(byUrl.values());
}

function sendGeminiError(res, err) {
  const rawMessage = err?.message || 'មានបញ្ហាក្នុងការភ្ជាប់ទៅកាន់ Gemini AI';
  const status = Number(err?.status || err?.statusCode) || 500;
  let friendlyMessage = rawMessage;

  if (status === 403 || rawMessage.includes('PERMISSION_DENIED')) {
    friendlyMessage = 'ការអនុញ្ញាត API Key ត្រូវបានបដិសេធ (PERMISSION_DENIED)។ សូមពិនិត្យ GEMINI_API_KEY នៅក្នុង Settings > Secrets។';
  } else if (status === 400 && rawMessage.includes('API_KEY_INVALID')) {
    friendlyMessage = 'GEMINI_API_KEY មិនត្រឹមត្រូវទេ។ សូមពិនិត្យឡើងវិញនៅក្នុង Settings > Secrets។';
  } else if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    friendlyMessage = 'លើសកម្រិតប្រើប្រាស់ API បណ្តោះអាសន្ន (429)។ សូមរង់ចាំបន្តិច ហើយសាកល្បងម្តងទៀត។';
  }

  console.error('[AI API Error]', status, rawMessage);
  return res.status(status >= 400 && status < 600 ? status : 500).json({
    error: friendlyMessage,
    details: rawMessage,
  });
}

function formatSchoolContext(schoolProfile = {}) {
  return [
    `ឈ្មោះសាលារៀន: ${schoolProfile.schoolName || 'សាលាបឋមសិក្សាគំរូ'}`,
    `លេខកូដសាលា: ${schoolProfile.schoolCode || 'មិនទាន់បញ្ចូល'}`,
    `ឆ្នាំសិក្សា: ${schoolProfile.academicYear || '2026-2027'}`,
    `ឃុំ/សង្កាត់: ${schoolProfile.commune || 'មិនទាន់បញ្ចូល'}`,
    `ស្រុក/ក្រុង/ខណ្ឌ: ${schoolProfile.district || 'មិនទាន់បញ្ចូល'}`,
    `ខេត្ត/រាជធានី: ${schoolProfile.province || 'មិនទាន់បញ្ចូល'}`,
    `នាយកសាលា: ${schoolProfile.principalName || 'មិនទាន់បញ្ចូល'}`,
    `ទូរសព្ទនាយក: ${schoolProfile.principalPhone || 'មិនទាន់បញ្ចូល'}`,
    `អ្នកវាយតម្លៃ/បញ្ចូលទិន្នន័យ: ${schoolProfile.evaluatorName || 'មិនទាន់បញ្ចូល'}`,
  ].join('\n');
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()),
  });
});

app.post('/api/ai/search-templates', async (req, res) => {
  try {
    const ai = getAIClient();
    const { query = '', indicator = null, folder = null, schoolProfile = {} } = req.body || {};

    const contextParts = [];
    if (folder) {
      contextParts.push(`ថតឯកសារទី ${folder.folderNo}/២៩៖ ${folder.name} (${folder.standard})`);
      if (Array.isArray(folder.suggestedDocs) && folder.suggestedDocs.length) {
        contextParts.push(`ឯកសារតម្រូវក្នុងថត៖ ${folder.suggestedDocs.join(' | ')}`);
      }
    }
    if (indicator) {
      contextParts.push(`សូចនាករលេខ ${indicator.id}៖ ${indicator.title}`);
      if (Array.isArray(indicator.methodsList) && indicator.methodsList.length) {
        contextParts.push(`មធ្យោបាយផ្ទៀងផ្ទាត់ផ្លូវការ៖\n- ${indicator.methodsList.join('\n- ')}`);
      }
      if (indicator.formula?.expressionText) {
        contextParts.push(`វិធីគណនា៖ ${indicator.formula.expressionText}`);
      }
    }

    const prompt = [
      'ស្វែងរកព័ត៌មានផ្លូវការ និងទម្រង់គំរូឯកសារសម្រាប់ "ស្តង់ដាសាលាបឋមសិក្សាគំរូ ឆ្នាំសិក្សា ២០២៦-២០២៧" របស់ក្រសួងអប់រំ យុវជន និងកីឡា កម្ពុជា (MoEYS / PLP-MSS plp-mss.moeys.gov.kh)៖',
      query ? `សំណួរ/ប្រធានបទស្វែងរក៖ ${query}` : 'ស្វែងរកគោលការណ៍ណែនាំ ទម្រង់របាយការណ៍ លិខិតរដ្ឋបាល និងភស្តុតាងគំរូពាក់ព័ន្ធ',
      contextParts.length ? `\nបរិបទជាក់លាក់៖\n${contextParts.join('\n')}` : '',
      `\nព័ត៌មានសាលារៀន៖\n${formatSchoolContext(schoolProfile)}`,
      '\nសូមឆ្លើយជាភាសាខ្មែរផ្លូវការ ច្បាស់លាស់ និងមានប្រយោជន៍សម្រាប់សាលារៀនយកទៅអនុវត្តភ្លាម៖',
      '១. សង្ខេបគោលការណ៍ ឬព័ត៌មានថ្មីៗពីក្រសួងអប់រំ យុវជន និងកីឡា (២០២៥-២០២៧) ពាក់ព័ន្ធនឹងប្រធានបទនេះ',
      '២. បញ្ជីឯកសារភស្តុតាងជាក់ស្តែងដែលសាលារៀនត្រូវរៀបចំដាក់ក្នុងថតនេះ',
      '៣. គម្រោងរចនាសម្ព័ន្ធទម្រង់គំរូ (លិខិត ឬរបាយការណ៍) ដែលសាលាអាចប្រើប្រាស់បាន',
    ]
      .filter(Boolean)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: prompt,
      system_instruction:
        'អ្នកគឺជាទីប្រឹក្សាជាន់ខ្ពស់ផ្នែកវាយតម្លៃស្តង់ដាសាលាបឋមសិក្សាគំរូ (MoEYS Cambodia PLP-MSS 2026-2027)។ ប្រើ Google Search ដើម្បីស្វែងរកព័ត៌មានពិត និងទម្រង់ឯកសារផ្លូវការរបស់ក្រសួងអប់រំ យុវជន និងកីឡា កម្ពុជា ហើយឆ្លើយជាភាសាខ្មែរត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ។ កុំប្រឌិតទិន្នន័យ ឬឯកសារដែលមិនមានប្រភពច្បាស់លាស់។',
      tools: [{ type: 'google_search' }],
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    return res.json({
      answer: interaction.output_text || '',
      citations: extractCitations(interaction),
    });
  } catch (err) {
    return sendGeminiError(res, err);
  }
});

app.post('/api/ai/generate-evidence', async (req, res) => {
  try {
    const ai = getAIClient();
    const {
      docType = 'របាយការណ៍លទ្ធផលការងារ',
      indicator = null,
      folder = null,
      schoolProfile = {},
      assessmentData = {},
      customPrompt = '',
      useWebSearch = true,
    } = req.body || {};

    const lines = [
      `សូមផលិតឯកសារផ្លូវការពេញលេញសម្រាប់សាលារៀន ប្រភេទ៖ "${docType}"`,
      '',
      'ព័ត៌មានសាលារៀន៖',
      formatSchoolContext(schoolProfile),
      '',
    ];

    if (folder) {
      lines.push(`ថតឯកសារទី ${folder.folderNo}/២៩៖ ${folder.name}`);
      lines.push(`ផ្នែក/ស្តង់ដា៖ ${folder.standard}`);
      if (Array.isArray(folder.suggestedDocs) && folder.suggestedDocs.length) {
        lines.push(`បញ្ជីឯកសារតម្រូវក្នុងថត៖ ${folder.suggestedDocs.join(', ')}`);
      }
      lines.push('');
    }

    if (indicator) {
      lines.push(`សូចនាកររងលេខ ${indicator.id}៖ ${indicator.title}`);
      if (Array.isArray(indicator.methodsList) && indicator.methodsList.length) {
        lines.push(`មធ្យោបាយផ្ទៀងផ្ទាត់៖\n- ${indicator.methodsList.join('\n- ')}`);
      }
      if (indicator.formula?.expressionText) {
        lines.push(`រូបមន្តគណនា៖ ${indicator.formula.expressionText}`);
      }
      if (indicator.levels) {
        lines.push(
          `កម្រិតពិន្ទុ ១-៥៖ ពិន្ទុ១(${indicator.levels['1']}) | ពិន្ទុ២(${indicator.levels['2']}) | ពិន្ទុ៣(${indicator.levels['3']}) | ពិន្ទុ៤(${indicator.levels['4']}) | ពិន្ទុ៥(${indicator.levels['5']})`
        );
      }
      lines.push('');
    }

    if (assessmentData && (assessmentData.actualValue || assessmentData.numerator || assessmentData.score || assessmentData.note)) {
      lines.push('ទិន្នន័យជាក់ស្តែងដែលសាលាបានបញ្ចូល៖');
      if (assessmentData.numerator) lines.push(`- ភាគយក (${indicator?.formula?.numeratorLabel || 'ភាគយក'})៖ ${assessmentData.numerator}`);
      if (assessmentData.denominator) lines.push(`- ភាគបែង (${indicator?.formula?.denominatorLabel || 'ភាគបែង'})៖ ${assessmentData.denominator}`);
      if (assessmentData.actualValue !== undefined && assessmentData.actualValue !== '') {
        lines.push(`- តម្លៃជាក់ស្តែង៖ ${assessmentData.actualValue}${indicator?.formula?.unit === '%' ? '%' : ''}`);
      }
      if (assessmentData.score) lines.push(`- ពិន្ទុវាយតម្លៃដែលបានជ្រើស៖ ${assessmentData.score} / 5`);
      if (assessmentData.note) lines.push(`- កំណត់ចំណាំសាលា៖ ${assessmentData.note}`);
      lines.push('');
    }

    if (customPrompt && customPrompt.trim()) {
      lines.push(`សេចក្តីណែនាំបន្ថែមពីអ្នកប្រើប្រាស់៖ ${customPrompt.trim()}`);
      lines.push('');
    }

    lines.push(
      'លក្ខខណ្ឌទម្រង់ឯកសារផ្លូវការ (សំខាន់)៖',
      '១. បន្ទាត់ទី១ សរសេរជា៖ ចំណងជើង៖ <ចំណងជើងឯកសារសង្ខេបច្បាស់លាស់>',
      '២. បន្ទាត់ទី២ សរសេរត្រឹម៖ ---',
      '៣. បន្ទាប់មកសរសេរខ្លឹមសារឯកសារពេញលេញជាទម្រង់រដ្ឋបាលសាលារៀនកម្ពុជាពិតប្រាកដ៖',
      '   - ក្បាលលិខិត៖ ព្រះរាជាណាចក្រកម្ពុជា / ជាតិ សាសនា ព្រះមហាក្សត្រ',
      '   - ឋានានុក្រមរដ្ឋបាល៖ មន្ទីរអប់រំ យុវជន និងកីឡាខេត្ត/រាជធានី > ការិយាល័យអប់រំ យុវជន និងកីឡាក្រុង/ស្រុក/ខណ្ឌ > ឈ្មោះសាលា',
      '   - លេខឯកសារ / កាលបរិច្ឆេទ (ចុរកតិ/សុរិយគតិ ឆ្នាំ២០២៦-២០២៧) / កម្មវត្ថុ / យោង (ប្រសិនបើជាលិខិត ឬដីកា)',
      '   - ខ្លឹមសារពិស្តារ តារាងទិន្នន័យ/ឈ្មោះ (ប្រើទម្រង់តារាងអត្ថបទស្អាត ឬចំណុចរៀបរាប់) សមស្របតាមមធ្យោបាយផ្ទៀងផ្ទាត់',
      '   - ចន្លោះហត្ថលេខា ត្រានាយកសាលា ឬប្រធាន គ.គ.ស. តាមប្រភេទឯកសារ',
      '៤. ហាមប្រើសញ្ញា Markdown ដូចជា ** ឬ ### ក្នុងខ្លឹមសារឯកសារ ដើម្បីអាចបោះពុម្ពជា PDF និង Word បានស្អាតភ្លាមៗ។',
      '៥. ប្រើអក្ខរាវិរុទ្ធខ្មែរត្រឹមត្រូវ ១០០% តាមវចនានុក្រមសម្តេចព្រះសង្ឃរាជ ជួន ណាត និងពាក្យបច្ចេកទេសផ្លូវការរបស់ MoEYS។'
    );

    const requestOptions = {
      model: 'gemini-4-hydrogen',
      input: lines.join('\n'),
      system_instruction:
        'អ្នកគឺជាអ្នកជំនាញរដ្ឋបាលអប់រំ និងការវាយតម្លៃសាលាបឋមសិក្សាគំរូ (PLP-MSS 2026-2027) របស់ក្រសួងអប់រំ យុវជន និងកីឡា កម្ពុជា។ អ្នកផលិតឯកសារផ្លូវការ លិខិតបង្គាប់ការ ដីកា ផែនការ កំណត់ហេតុប្រជុំ និងរបាយការណ៍ ដែលមានគុណភាពខ្ពស់ សមស្របតាមទម្រង់រដ្ឋបាលខ្មែរពិតប្រាកដ និងផ្ទៀងផ្ទាត់តាមស្តង់ដាទាំង៥ ថតទាំង២៩ និងសូចនាករទាំង៧០។ ប្រសិនបើទិន្នន័យតួលេខជាក់ស្តែងខ្លះមិនទាន់មាន សូមដាក់ [បំពេញតួលេខ...] ឬតារាងត្រៀមបំពេញ កុំប្រឌិតលទ្ធផលក្លែងក្លាយដោយមិនបញ្ជាក់។',
      generation_config: { thinking_level: 'low' },
      store: false,
    };

    if (useWebSearch !== false) {
      requestOptions.tools = [{ type: 'google_search' }];
    }

    const interaction = await ai.interactions.create(requestOptions);
    const rawText = (interaction.output_text || '').trim();

    let title = `${docType}${indicator ? ` (${indicator.id})` : folder ? ` (ថត ${folder.folderNo})` : ''}`;
    let content = rawText;

    const splitIndex = rawText.indexOf('\n---');
    if (splitIndex !== -1) {
      const headerLine = rawText.slice(0, splitIndex).trim();
      const titleMatch = headerLine.match(/^ចំណងជើង[៖:]\s*(.+)$/m);
      if (titleMatch && titleMatch[1]) {
        title = titleMatch[1].trim();
      }
      content = rawText.slice(splitIndex + 4).trim();
    } else {
      const firstLineMatch = rawText.match(/^ចំណងជើង[៖:]\s*(.+)\n+/);
      if (firstLineMatch) {
        title = firstLineMatch[1].trim();
        content = rawText.slice(firstLineMatch[0].length).trim();
      }
    }

    return res.json({
      title,
      content,
      citations: extractCitations(interaction),
    });
  } catch (err) {
    return sendGeminiError(res, err);
  }
});

app.post('/api/ai/spellcheck', async (req, res) => {
  try {
    const ai = getAIClient();
    const { text = '', context = '' } = req.body || {};
    if (!text || !text.trim()) {
      return res.status(400).json({ error: 'សូមបញ្ចូលអត្ថបទជាមុនសិន ដើម្បីពិនិត្យអក្ខរាវិរុទ្ធ។' });
    }

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: [
        context ? `បរិបទឯកសារ៖ ${context}\n` : '',
        'សូមពិនិត្យ និងកែតម្រូវអក្ខរាវិរុទ្ធខ្មែរ វេយ្យាករណ៍ ការដកឃ្លា លេខខ្មែរ/សកល និងរចនាបទរដ្ឋបាលផ្លូវការក្រសួងអប់រំ យុវជន និងកីឡា លើអត្ថបទខាងក្រោម៖',
        '---',
        text,
      ].join('\n'),
      system_instruction:
        'អ្នកគឺជាបណ្ណាធិការភាសាខ្មែរផ្លូវការ ជំនាញខាងអក្ខរាវិរុទ្ធខ្មែរតាមវចនានុក្រមសម្តេចព្រះសង្ឃរាជ ជួន ណាត និងលិខិតរដ្ឋបាលសាលារៀន (MoEYS Cambodia)។ រក្សាទម្រង់ដើមនៃឯកសារ ហើយកែតែកំហុសអក្ខរាវិរុទ្ធ ពាក្យបច្ចេកទេសខុស (ឧ. ការប្រើ ណ/ន, ទ/ត, ប្រកបជើងខុស, ពាក្យខ្ចី, សញ្ញាវណ្ណយុត្តិ) និងឃ្លារដ្ឋបាលឱ្យសមរម្យ។',
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            correctedText: {
              type: 'string',
              description: 'អត្ថបទពេញដែលបានកែអក្ខរាវិរុទ្ធ និងសម្រួលឃ្លារួចរាល់',
            },
            summary: {
              type: 'string',
              description: 'សេចក្តីសង្ខេបខ្លីអំពីការកែតម្រូវជារួម',
            },
            issues: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  original: { type: 'string' },
                  suggestion: { type: 'string' },
                  reason: { type: 'string' },
                },
                required: ['original', 'suggestion', 'reason'],
              },
            },
          },
          required: ['correctedText', 'summary', 'issues'],
        },
      },
    });

    const parsed = JSON.parse((interaction.output_text || '{}').trim());
    return res.json(parsed);
  } catch (err) {
    return sendGeminiError(res, err);
  }
});

app.post('/api/ai/report-summary', async (req, res) => {
  try {
    const ai = getAIClient();
    const {
      schoolProfile = {},
      totalsByStandard = [],
      overallScore = 0,
      maxScore = 350,
      overallPercent = 0,
      passStatus = '',
      weakIndicators = [],
      strongIndicators = [],
    } = req.body || {};

    const prompt = [
      'សូមសរសេរផ្នែកពិពណ៌នាសម្រាប់របាយការណ៍ស្វ័យរង្វាយតម្លៃសាលាបឋមសិក្សាគំរូ (ឧបសម្ព័ន្ធទី៣ របស់ក្រសួងអប់រំ យុវជន និងកីឡា ឆ្នាំសិក្សា ២០២៦-២០២៧) ដោយផ្អែកលើលទ្ធផលពិតខាងក្រោម៖',
      '',
      formatSchoolContext(schoolProfile),
      '',
      `ពិន្ទុសរុប៖ ${overallScore} / ${maxScore} (${overallPercent}%) — ស្ថានភាព៖ ${passStatus}`,
      '',
      'ពិន្ទុតាមស្តង់ដាទាំង៥៖',
      ...totalsByStandard.map(
        (s) => `- ${s.standard}៖ ${s.score}/${s.maxScore} ពិន្ទុ (${s.percent}%) • បំពេញ ${s.completed}/${s.total} សូចនាករ`
      ),
      '',
      'សូចនាករខ្លាំង (ពិន្ទុ ៤-៥)៖',
      ...(strongIndicators.length
        ? strongIndicators.slice(0, 12).map((i) => `- [${i.id}] ${i.title}: ${i.score} ពិន្ទុ`)
        : ['- មិនទាន់មានទិន្នន័យ']),
      '',
      'សូចនាករត្រូវកែលម្អ (ពិន្ទុ ១-២ ឬមិនទាន់បំពេញ)៖',
      ...(weakIndicators.length
        ? weakIndicators.slice(0, 15).map((i) => `- [${i.id}] ${i.title}: ${i.score || 'មិនទាន់វាយតម្លៃ'} ពិន្ទុ`)
        : ['- គ្មានសូចនាករខ្សោយទេ']),
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: prompt,
      system_instruction:
        'អ្នកគឺជាអ្នកជំនាញអប់រំរៀបចំរបាយការណ៍ស្វ័យរង្វាយតម្លៃសាលាបឋមសិក្សាគំរូតាមឧបសម្ព័ន្ធទី៣ MoEYS 2026-2027។ សរសេរជាភាសាខ្មែរផ្លូវការ យោងលើលេខសូចនាករ និងពិន្ទុជាក់ស្តែងរបស់សាលា។ កុំប្រើសញ្ញា Markdown ដូចជា ** ឬ ###។',
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            strengths: { type: 'string', description: 'ចំណុចខ្លាំងសំខាន់ៗរបស់សាលារៀន' },
            weaknesses: { type: 'string', description: 'ចំណុចខ្វះខាត និងបញ្ហាប្រឈម' },
            recommendations: { type: 'string', description: 'អនុសាសន៍ និងវិធានការកែលម្អជាក់ស្តែង' },
            conclusion: { type: 'string', description: 'សេចក្តីសន្និដ្ឋាន និងការប្តេជ្ញាចិត្តរបស់សាលា' },
          },
          required: ['strengths', 'weaknesses', 'recommendations', 'conclusion'],
        },
      },
    });

    const parsed = JSON.parse((interaction.output_text || '{}').trim());
    return res.json(parsed);
  } catch (err) {
    return sendGeminiError(res, err);
  }
});

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'model school-from user100.html'));
});

app.use(express.static(__dirname));

const server = app.listen(PORT, HOST, () => {
  console.log(`Server running at http://${HOST}:${PORT}`);
});
server.requestTimeout = 180000;
server.headersTimeout = 185000;
