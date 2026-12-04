// The built-in BOSS blueprint (Business Objectives Software Supplement): a content type
// with a step-by-step form and a document template, ready to add to any project.
// test/bossBlueprint.test.ts renders it from sample data.
import type { DocumentTemplateDef, FieldDef, FormLayout, TemplateBlock, TemplateTheme } from '@opencms/shared';

const text = (uid: string, displayName: string, extra: Partial<FieldDef> = {}) =>
  ({ uid, displayName, type: 'text', ...extra }) as FieldDef;
const multiline = (uid: string, displayName: string, extra: Partial<FieldDef> = {}) =>
  ({ uid, displayName, type: 'multiline', ...extra }) as FieldDef;
const rating = (uid: string, displayName: string): FieldDef => ({
  uid, displayName, type: 'select', required: true,
  options: { choices: [{ value: 'highest', label: 'Highest' }, { value: 'mid', label: 'Mid' }, { value: 'lowest', label: 'Lowest' }] },
});

const DIMENSIONS = [['scope', 'Scope'], ['schedule', 'Schedule'], ['cost', 'Cost'], ['limitations', 'Limitations']] as const;

export const BOSS_SCHEMA: FieldDef[] = [
  text('project_title', 'Project title', { required: true, helpText: 'A short name (1–3 words) that sets the project apart from existing systems.' }),
  text('customer_name', 'Customer', { required: true }),
  text('doc_version', 'Document version', { helpText: 'Shown on the cover and in the footer. Defaults to 1.0.' }),
  { uid: 'date', displayName: 'Document date', type: 'date' },
  {
    uid: 'revision_history', displayName: 'Revision history', type: 'group', multiple: true, required: true,
    fields: [
      text('revision', 'Revision'),
      { uid: 'date', displayName: 'Date', type: 'date' },
      text('authors', 'Author(s)', { required: true }),
      multiline('summary', 'Summary of changes'),
    ],
  },
  multiline('document_intent', 'Document intent'),
  multiline('functional_purpose', 'Functional purpose', { required: true, helpText: 'The elevator pitch: what business problem the system will solve or improve.' }),
  multiline('business_purpose', 'Business purpose', { required: true, helpText: 'Why someone would include funding for this project in their budget.' }),
  text('measures_of_success', 'Measures of success', { multiple: true, required: true, helpText: 'Concrete and measurable.' }),
  {
    uid: 'mission_profile', displayName: 'Project profile', type: 'group',
    helpText: 'Which matters most if a choice has to be made.',
    fields: DIMENSIONS.map(([uid, label]) => rating(uid, label)),
  },
  {
    uid: 'profile_reasoning', displayName: 'Profile reasoning', type: 'group',
    fields: DIMENSIONS.map(([uid, label]) => multiline(uid, label)),
  },
  text('risks', 'Risks', { multiple: true, required: true }),
  {
    uid: 'stakeholders', displayName: 'Stakeholders', type: 'group',
    fields: [
      text('payers', 'Who will pay for the system (payers)', { multiple: true }),
      text('users', 'Who will use the system (users)', { multiple: true }),
      text('gainers', 'Who will gain an advantage', { multiple: true }),
      text('losers', 'Who will lose an advantage', { multiple: true }),
    ],
  },
  multiline('stakeholder_notes', 'Stakeholder notes'),
  multiline('context_description', 'Context', { required: true }),
  multiline('context_diagram_note', 'Context diagram note', { helpText: 'The diagram is drawn from the events: who interacts with whom.' }),
  {
    uid: 'events', displayName: 'Events', type: 'group', multiple: true, required: true,
    fields: [
      text('from_stakeholder', 'From', { required: true, helpText: 'Who starts the interaction. "System" is the system itself.' }),
      text('to_stakeholder', 'To', { required: true }),
      multiline('description', 'Description'),
      {
        uid: 'event_items', displayName: 'Events', type: 'group', multiple: true,
        fields: [
          text('name', 'Event'),
          {
            uid: 'scenarios', displayName: 'Scenarios', type: 'group', multiple: true,
            fields: [
              text('name', 'Use case name'),
              multiline('user_story', 'User story'),
              multiline('precondition', 'Precondition'),
              multiline('postcondition', 'Post condition'),
              multiline('triggers', 'Triggers'),
              multiline('steps', 'Steps'),
              multiline('exceptions', 'Exceptions'),
            ],
          },
        ],
      },
    ],
  },
  text('assumptions', 'Assumptions', { multiple: true }),
  text('notes_questions', 'Notes and questions', { multiple: true }),
  {
    uid: 'glossary', displayName: 'Glossary', type: 'group', multiple: true,
    fields: [text('term', 'Term', { required: true }), multiline('definition', 'Definition')],
  },
];

// The form's steps (the finished document is in the entry's Document panel).
export const BOSS_FORM_LAYOUT: FormLayout = {
  steps: [
    { title: 'Project info', fields: ['project_title', 'customer_name', 'doc_version', 'date'] },
    { title: 'Revision history', fields: ['revision_history'] },
    { title: 'Intro & purpose', fields: ['document_intent', 'functional_purpose', 'business_purpose'] },
    { title: 'Measures of success', fields: ['measures_of_success'] },
    { title: 'Project profile', fields: ['mission_profile', 'profile_reasoning'] },
    { title: 'Risks', fields: ['risks'] },
    { title: 'Stakeholders', fields: ['stakeholders', 'stakeholder_notes'] },
    { title: 'Context', fields: ['context_description', 'context_diagram_note'] },
    { title: 'Events', fields: ['events'] },
    { title: 'Assumptions & notes', fields: ['assumptions', 'notes_questions', 'glossary'] },
  ],
};

// ── Template ─────────────────────────────────────────────────────────────────

const TITLE = '{{project_title|Untitled Project}}';
const h1 = (t: string, numbered = true, pageBreakBefore = false): TemplateBlock => ({ type: 'heading', level: 1, text: t, numbered, ...(pageBreakBefore && { pageBreakBefore }) });
const h2 = (t: string): TemplateBlock => ({ type: 'heading', level: 2, text: t, numbered: true });
const p = (t: string, emptyText?: string): TemplateBlock => ({ type: 'text', text: t, ...(emptyText !== undefined && { emptyText }) });
const bullets = (path: string): TemplateBlock => ({ type: 'list', path, emptyText: '—' });

const STAKEHOLDER_GROUPS = [
  ['payers', 'Those who will pay for the system (Payers)'],
  ['users', 'Those who will use the system (Users)'],
  ['gainers', 'Those who will gain an advantage (Who Gains)'],
  ['losers', 'Those who will lose an advantage (Who Loses)'],
] as const;

const USE_CASE_FIELDS = [
  ['precondition', 'Precondition'], ['postcondition', 'Post condition'], ['triggers', 'Triggers'], ['steps', 'Steps'], ['exceptions', 'Exceptions'],
] as const;

const useCase = (name: string): TemplateBlock => ({
  type: 'heading', level: 4, text: `Use Case {{event.$index}}.{{item.$index}}.{{scenario.$index}}${name}`,
});

export const BOSS_LAYOUT: TemplateBlock[] = [
  {
    type: 'cover',
    children: [
      { type: 'text', style: 'title', text: 'Business Objectives Software Supplement (BOSS)' },
      { type: 'text', style: 'title', text: `for ${TITLE}` },
      { type: 'text', style: 'subtitle', text: '{{customer_name}}' },
      { type: 'text', style: 'subtitle', text: 'Version {{doc_version|1.0}}' },
      { type: 'text', style: 'subtitle', text: '{{date}}' },
    ],
  },

  // The Word version opens with a table of contents (Word fills in the page numbers).
  { type: 'heading', level: 1, text: 'Table of Contents', only: 'docx' },
  { type: 'text', style: 'muted', text: 'Right-click the table below and select "Update Field → Update entire table" to populate page numbers.', only: 'docx' },
  { type: 'toc', only: 'docx' },

  h1('Revision History', false, true),
  {
    type: 'table', path: 'revision_history', alias: 'rev', emptyCell: '—',
    columns: [
      { header: 'Document Revision', text: '{{rev.revision}}' },
      { header: 'Date', text: '{{rev.date}}' },
      { header: 'Author(s)', text: '{{rev.authors}}' },
      { header: 'Summary of changes', text: '{{rev.summary}}' },
    ],
  },

  h1('Introduction', true, true),
  p('During initial discussions, it is often helpful to give the project a short name (typically 1–3 words). This will allow for the proposed project to be differentiated from any existing systems, products, or projects that may cause confusion.'),
  p(`This document will refer to the system as ${TITLE}.`),

  h2('Document Intent'),
  p('{{document_intent}}', '—'),

  h2('Functional Purpose'),
  p('The functional purpose describes the elevator pitch summary of what the business problem this system will solve/improve.'),
  p('{{functional_purpose}}', '—'),

  h2('Business Purpose'),
  p('The business purpose describes why someone would include funding in their budget for this project.'),
  p('{{business_purpose}}', '—'),

  h2('Measures of Success'),
  p('The measures of success list how the team will be measured against the business and functional purposes. The measures of success must always be concrete and measurable.'),
  bullets('measures_of_success'),

  h2('Project Profile'),
  p('There is always an inherent conflict between scope, budget available, schedule, and limitations. The project profile helps the team determine what is most important, should a choice need to be made.'),
  {
    type: 'table', emptyCell: '—',
    columns: [{ header: 'Dimension', text: '' }, { header: 'Rating', text: '' }, { header: 'Reasoning', text: '' }],
    rows: DIMENSIONS.map(([uid, label]) => [label, `{{mission_profile.${uid}}}`, `{{profile_reasoning.${uid}}}`]),
  },

  h2('Risks'),
  p('Identify the project risks that the organization faces should the project, or some portion of it, fail.'),
  bullets('risks'),

  h2('Stakeholders'),
  p(`For a project to successfully solve the business problem, it is important to determine the impact on any personas/stakeholders that will interact with the resulting system. Stakeholders of ${TITLE} fall into four categories:`),
  ...STAKEHOLDER_GROUPS.map(([uid, label]): TemplateBlock => ({
    type: 'if', path: `stakeholders.${uid}`,
    children: [{ type: 'heading', level: 3, text: label }, { type: 'list', path: `stakeholders.${uid}` }],
  })),
  {
    type: 'if', path: 'stakeholder_notes',
    children: [{ type: 'heading', level: 3, text: 'Additional Notes' }, p('{{stakeholder_notes}}')],
  },

  h2('Context'),
  p('{{context_description}}', '—'),
  { type: 'heading', level: 3, text: 'Work Context Diagram', numbered: true },
  p(`Figure 1 – Context Diagram shows the work context diagram for ${TITLE}. The work context diagram shows all entities that have knowledge of ${TITLE} and interact with it. The direction of the arrows indicates which entity will initiate the event.`),
  {
    type: 'diagram', kind: 'context', path: 'events', from: 'from_stakeholder', to: 'to_stakeholder',
    label: '{{project_title|System}}', caption: `Figure 1 – ${TITLE} Context Diagram`,
    emptyText: '[Context diagram — see application for interactive view]',
  },
  p('{{context_diagram_note}}'),

  h2('Assumptions'),
  p('It is valuable to list the assumptions that the project team and developers are making about things on which they will base their planning decisions.'),
  bullets('assumptions'),

  h2('Notes/Questions'),
  p('This is a generic area in which the team can place general notes, comments, or questions needing follow up.'),
  bullets('notes_questions'),

  h2('Glossary of Terms'),
  {
    type: 'table', path: 'glossary', alias: 'g', emptyCell: '—',
    columns: [{ header: 'Term', text: '{{g.term}}' }, { header: 'Definition', text: '{{g.definition}}' }],
  },
  { type: 'if', path: 'glossary', not: true, children: [{ type: 'text', style: 'bullet', text: '—' }] },

  h1('Events', true, true),
  p('This generated events list is the beginning of creating a backlog. Items in this list do not need to be prioritized nor are they necessarily needed for an initial version of software. The purpose of this activity is to brainstorm items that may be on the final list of functionality the system will provide.'),
  p('Each scenario below may also contain use cases which may elaborate on current processes or an "artist\'s conception" of how the scenario might be implemented. Use cases are NOT to be confused with user stories which are an agile construct.'),
  {
    type: 'repeat', path: 'events', alias: 'event',
    children: [
      h2('{{event.from_stakeholder|?}} to {{event.to_stakeholder|?}} Desired Events/Actions/Behaviors'),
      p(`This section describes how {{event.from_stakeholder|?}} interacts with ${TITLE} in relation to {{event.to_stakeholder|?}}.`),
      p('{{event.description}}'),
      {
        type: 'repeat', path: 'event.event_items', alias: 'item',
        children: [
          { type: 'if', path: 'item.name', children: [{ type: 'heading', level: 3, text: '{{item.name}}', numbered: true }] },
          { type: 'if', path: 'item.name', not: true, children: [{ type: 'heading', level: 3, text: 'Event {{event.$index}}.{{item.$index}}', numbered: true }] },
          {
            type: 'repeat', path: 'item.scenarios', alias: 'scenario',
            children: [
              p('{{scenario.user_story}}'),
              { type: 'if', path: 'scenario.name', children: [useCase(': {{scenario.name}}')] },
              { type: 'if', path: 'scenario.name', not: true, children: [useCase('')] },
              ...USE_CASE_FIELDS.flatMap(([uid, label]): TemplateBlock[] => [
                { type: 'text', style: 'label', text: label },
                { type: 'text', style: 'value', text: `{{scenario.${uid}}}`, emptyText: '—' },
              ]),
            ],
          },
        ],
      },
    ],
  },
];

export const BOSS_THEME: TemplateTheme = { headingFont: 'Arial', bodyFont: 'Verdana', color: '#1A5276', fontSize: 11 };

export const BOSS_TEMPLATE: DocumentTemplateDef = {
  layout: BOSS_LAYOUT,
  theme: BOSS_THEME,
  page: {
    size: 'A4',
    margins: { top: 20, right: 20, bottom: 20, left: 20 },
    header: { left: `BOSS for ${TITLE}`, right: '{{$page}}' },
    footer: { left: 'OpenCMS  |  Proprietary Information', right: 'Version {{doc_version|1.0}}' },
  },
};

export const BOSS_BLUEPRINT = {
  id: 'boss',
  title: 'BOSS document',
  description: 'Business Objectives Software Supplement: purpose, project profile, stakeholders, context diagram and events.',
  contentType: { uid: 'boss', title: 'BOSS document', titleField: 'project_title', schema: BOSS_SCHEMA, formLayout: BOSS_FORM_LAYOUT },
  template: { name: 'BOSS', ...BOSS_TEMPLATE },
};