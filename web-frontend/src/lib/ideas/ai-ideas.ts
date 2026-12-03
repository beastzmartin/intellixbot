import type { ActionResults, IdeaAiAction, ProjectProposal, StructuredIdea } from '@/lib/api/ai-ideas.api';

export const ACTION_LABELS: Record<IdeaAiAction, string> = {
  improve: 'Improve',
  expand: 'Expand',
  summarize: 'Summarise',
  alternatives: 'Alternatives',
  feasibility: 'Feasibility',
  action_plan: 'Action plan',
};

export const ACTION_HINTS: Record<IdeaAiAction, string> = {
  improve: 'Clearer title and description, same meaning',
  expand: 'Adds context, who benefits and how it could work',
  summarize: 'Two or three sentences and the key points',
  alternatives: 'Different ways to reach the same goal',
  feasibility: 'Honest assessment with assumptions and blockers',
  action_plan: 'Phases, steps, milestones and measures',
};

export const EFFORT_LEVELS: Array<StructuredIdea['estimatedEffort']['level']> = ['XS', 'S', 'M', 'L', 'XL'];
export const EFFORT_LABELS: Record<string, string> = {
  XS: 'Under a day',
  S: '1–3 days',
  M: '1–2 weeks',
  L: '2–6 weeks',
  XL: 'More than 6 weeks',
};

export const clean = (items: string[]) => items.map((i) => i.trim()).filter(Boolean);

/** Same Markdown layout the server uses, built from the fields as the person edited them. */
export function composeDescription(s: StructuredIdea): string {
  const parts: string[] = [];
  if (s.summary.trim()) parts.push(s.summary.trim());
  const section = (heading: string, body: string) => {
    if (body.trim()) parts.push(`## ${heading}\n${body.trim()}`);
  };
  const bullets = (items: string[]) => clean(items).map((i) => `- ${i}`).join('\n');
  section('Objective', s.objective);
  section('Expected benefits', bullets(s.expectedBenefits));
  section('Implementation approach', s.implementationApproach);
  section(
    'Estimated effort',
    `${s.estimatedEffort.level} (${EFFORT_LABELS[s.estimatedEffort.level]})${s.estimatedEffort.rationale.trim() ? `: ${s.estimatedEffort.rationale.trim()}` : ''}`,
  );
  section('Risks', bullets(s.risks));
  section('Suggested next steps', clean(s.nextSteps).map((n, i) => `${i + 1}. ${n}`).join('\n'));
  section('Open questions', bullets(s.openQuestions));
  return parts.join('\n\n').slice(0, 20_000);
}

export function composeProposal(p: ProjectProposal, ideaTitle: string): string {
  const parts = [p.summary.trim(), `_From the idea “${ideaTitle}”._`];
  const bullets = (h: string, items: string[]) => {
    if (clean(items).length) parts.push(`## ${h}\n${clean(items).map((i) => `- ${i}`).join('\n')}`);
  };
  bullets('Objectives', p.objectives);
  bullets('In scope', p.inScope);
  bullets('Out of scope', p.outOfScope);
  bullets('Deliverables', p.deliverables);
  const ms = p.milestones.filter((m) => m.name.trim());
  if (ms.length)
    parts.push(
      `## Milestones\n${ms.map((m, i) => `${i + 1}. **${m.name}**${m.durationWeeks !== null ? ` (${m.durationWeeks} wk)` : ''}${m.description ? ` – ${m.description}` : ''}`).join('\n')}`,
    );
  const risks = p.risks.filter((r) => r.risk.trim());
  if (risks.length) parts.push(`## Risks\n${risks.map((r) => `- ${r.risk}${r.mitigation ? ` → ${r.mitigation}` : ''}`).join('\n')}`);
  bullets('Success metrics', p.successMetrics);
  if (p.estimatedDuration.trim()) parts.push(`Estimated duration: ${p.estimatedDuration.trim()}`);
  return parts.filter(Boolean).join('\n\n').slice(0, 20_000);
}

const list = (items: string[]) => items.map((i) => `- ${i}`).join('\n');

/** Plain text of an action result, for copying or keeping in the idea. */
export function actionText(action: IdeaAiAction, result: ActionResults[IdeaAiAction]): string {
  switch (action) {
    case 'improve': {
      const r = result as ActionResults['improve'];
      return `${r.title}\n\n${r.description}`;
    }
    case 'expand':
      return (result as ActionResults['expand']).description;
    case 'summarize': {
      const r = result as ActionResults['summarize'];
      return [r.summary, list(r.keyPoints)].filter(Boolean).join('\n\n');
    }
    case 'alternatives':
      return (result as ActionResults['alternatives']).alternatives
        .map((a, i) => `${i + 1}. **${a.title}** – ${a.description}\n   Trade-offs: ${a.tradeoffs}\n   Better when: ${a.betterWhen}`)
        .join('\n');
    case 'feasibility': {
      const r = result as ActionResults['feasibility'];
      return [
        `Overall: ${r.overall.toLowerCase()}. ${r.summary}`,
        list(r.dimensions.map((d) => `${d.dimension}: ${d.rating.toLowerCase()} – ${d.reasoning}`)),
        r.assumptions.length ? `Assumptions:\n${list(r.assumptions)}` : '',
        r.blockers.length ? `Blockers:\n${list(r.blockers)}` : '',
        r.openQuestions.length ? `Open questions:\n${list(r.openQuestions)}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    case 'action_plan': {
      const r = result as ActionResults['action_plan'];
      return [
        ...r.phases.map(
          (p) =>
            `**${p.name}** – ${p.goal}\n${p.steps
              .map((s) => `- ${s.title}${s.ownerRole ? ` (${s.ownerRole})` : ''}${s.duration ? `, ${s.duration}` : ''}${s.detail ? `: ${s.detail}` : ''}`)
              .join('\n')}`,
        ),
        r.milestones.length ? `Milestones:\n${list(r.milestones)}` : '',
        r.successMeasures.length ? `Success measures:\n${list(r.successMeasures)}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    default:
      return '';
  }
}

const SECTION: Record<IdeaAiAction, string> = {
  improve: '',
  expand: '',
  summarize: 'Summary',
  alternatives: 'Alternatives considered',
  feasibility: 'Feasibility',
  action_plan: 'Action plan',
};

/**
 * What saving a result would do to the idea: improve replaces title and description, expand replaces the
 * description, the others add a section. The person confirms this before anything is written.
 */
export function applyResult(
  action: IdeaAiAction,
  result: ActionResults[IdeaAiAction],
  idea: { title: string; description: string | null },
): { title: string; description: string } {
  if (action === 'improve') {
    const r = result as ActionResults['improve'];
    return { title: r.title.trim() || idea.title, description: r.description };
  }
  if (action === 'expand') return { title: idea.title, description: (result as ActionResults['expand']).description };
  const current = (idea.description || '').trim();
  const block = `## ${SECTION[action]}\n${actionText(action, result)}`;
  return { title: idea.title, description: `${current ? `${current}\n\n` : ''}${block}`.slice(0, 20_000) };
}

export const RELATION_LABELS: Record<string, string> = {
  DUPLICATE: 'Likely duplicate',
  OVERLAPPING: 'Overlaps',
  RELATED: 'Related',
  COMPLEMENTARY: 'Works well with',
};
