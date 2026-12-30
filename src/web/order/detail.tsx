// The points of the review, what was used, what was asked for, and how it ended.
import { useState, type ReactNode } from 'react';
import type { Criterion, CriterionReview, DeliveryReport } from '../../core/contracts.ts';
import type { OrderPage } from '../../core/page-views.ts';
import { kindWords, largeWords, notToBeHadWords, testsWords, workedWords } from '../../core/words.ts';
import { Tabs } from '../glass.tsx';
import { Icon, type IconName } from '../parts.tsx';
import type { Language } from '../words.ts';
import { ORDER_WORDS, type OrderWords } from '../words/order.ts';
import { durationSaid, tokensSaid } from '../words/standing.ts';

type Tab = keyof OrderWords['tabs'];

export function Detail({ page, language }: { page: OrderPage; language: Language }): ReactNode {
  const own = ORDER_WORDS[language];
  const [tab, setTab] = useState<Tab>('points');
  return (
    <section className="order-panel detail">
      <header>
        <Tabs small label={own.more} value={tab} onChange={setTab} options={(['points', 'usage', 'asked', ...(page.report ? (['report'] as const) : [])] as const).map((value) => ({ value, label: own.tabs[value] }))} />
      </header>
      <div className="detail-in">
        {tab === 'points' && <Points page={page} own={own} />}
        {tab === 'usage' && <Usage page={page} own={own} language={language} />}
        {tab === 'asked' && <Asked page={page} own={own} language={language} />}
        {tab === 'report' && page.report && <Report report={page.report} own={own} language={language} />}
      </div>
    </section>
  );
}

interface Point {
  criterion: Criterion;
  review: CriterionReview | null;
  look: 'pass' | 'fail' | 'unverified' | 'none' | 'yours' | 'later';
  said: string;
}
const SIGNS: Record<Point['look'], IconName> = { pass: 'ok', fail: 'x', unverified: 'alert', none: 'minus', yours: 'hand', later: 'minus' };
const FIRST: readonly Point['look'][] = ['yours', 'fail', 'unverified', 'later', 'none', 'pass'];

function pointsOf(page: OrderPage, own: OrderWords): Point[] {
  const { workOrder, latestReview } = page.status;
  return (workOrder?.criteria ?? []).map((criterion): Point => {
    const review = latestReview?.criteria.find((r) => r.criterionId === criterion.id) ?? null;
    const result = review?.result ?? null;
    if (result === 'pass' || result === 'fail' || result === 'unverified') return { criterion, review, look: result, said: own.results[result] };
    // The owner judges what was kept for them, and what the second reader could not tell.
    if (criterion.check.kind === 'human' && page.row.closedAt === null) {
      if (page.row.cause === 'judgment_pending') return { criterion, review, look: 'yours', said: own.yourTry };
      if (criterion.check.needsPerson) return { criterion, review, look: 'later', said: own.laterTry };
    }
    return { criterion, review, look: 'none', said: review ? own.results.pending : own.notChecked };
  });
}

function proofOf({ criterion, review }: Point, own: OrderWords): string | null {
  if (!review?.evidence) return null;
  if (review.reviewer.startsWith('person:')) return own.proof.person;
  if (review.evidence.tool === 'command') return criterion.check.kind === 'command' ? `${criterion.check.outside ? own.proof.outside : own.proof.ran}: ${criterion.check.run.join(' ')}` : own.proof.ran;
  return review.evidence.tool === 'evaluator' ? own.proof.read : own.proof.compared;
}

function Points({ page, own }: { page: OrderPage; own: OrderWords }): ReactNode {
  const points = pointsOf(page, own);
  if (points.length === 0) return <p className="dim">{own.noPoints}</p>;
  const reviewed = page.status.latestReview;
  return (
    <>
      {reviewed ? <p className="big">{reviewed.passed}<small> {own.passedOf(reviewed.total)}</small></p> : <p className="dim">{own.notReviewed}</p>}
      <ul className="squares">
        {points.map((p) => (
          <li key={p.criterion.id} className={p.look} title={own.point(p.criterion.id, p.said)}>
            <Icon name={SIGNS[p.look]} size={11} />
            <span className="sr">{own.point(p.criterion.id, p.said)}</span>
          </li>
        ))}
      </ul>
      <ul className="points">
        {points.toSorted((a, b) => FIRST.indexOf(a.look) - FIRST.indexOf(b.look)).map((p) => {
          const { check } = p.criterion;
          const tails = p.look === 'fail' ? (p.review?.evidence?.runs ?? []).filter((r) => r.outputTail) : [];
          const proof = proofOf(p, own);
          return (
            <li key={p.criterion.id}>
              <span className={`sign-of ${p.look}`}><Icon name={SIGNS[p.look]} size={13} /></span>
              <div>
                <p lang="en">{p.criterion.expected}</p>
                <small><b className={p.look}>{p.said}</b>{proof && ` · ${proof}`}</small>
                {(p.look === 'yours' || p.look === 'later') && check.kind === 'human' && <details><summary>{own.howToTry}</summary><p lang="en">{check.instructions}</p></details>}
                {tails.length > 0 && <details><summary>{own.lastLines}</summary>{tails.map((run) => <pre key={run.runId}>{run.outputTail}</pre>)}</details>}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Bars({ rows, language }: { rows: { name: string; tokens: number | null }[]; language: Language }): ReactNode {
  const most = Math.max(1, ...rows.map((r) => r.tokens ?? 0));
  return (
    <ul className="bars">
      {rows.map((r) => (
        <li key={r.name}>
          <span>{r.name}</span>
          <b>{r.tokens === null ? '?' : tokensSaid(r.tokens, language)}</b>
          <i aria-hidden="true"><i style={{ transform: `scaleX(${(r.tokens ?? 0) / most})` }} /></i>
        </li>
      ))}
    </ul>
  );
}

function Usage({ page, own, language }: { page: OrderPage; own: OrderWords; language: Language }): ReactNode {
  const { usage } = page;
  const worked = page.status.workedBy ?? [];
  if (usage.calls === 0) return <p className="dim">{own.noUsage}</p>;
  const steps = usage.steps.filter((s) => s.calls > 0).map((s) => ({ name: own.steps[s.step], tokens: s.tokens }));
  // A model whose program told no count is named without one, never as nothing.
  const models = usage.models.map((m) => ({
    name: m.model,
    tokens: m.tokens === 0 && [m.freshInputTokens, m.outputTokens, m.cacheReadTokens, m.cacheWriteTokens].every((n) => n === null) ? null : m.tokens,
  }));
  if (usage.unnamed.tokens > 0) models.push({ name: own.unnamed, tokens: usage.unnamed.tokens });
  return (
    <>
      <p className="big">{tokensSaid(usage.tokens, language)}<small> {own.tokens} · {own.callCount(usage.calls)}</small></p>
      {usage.unmeasuredCalls > 0 && <p className="dim">{own.unmeasured(usage.unmeasuredCalls)}</p>}
      {steps.length > 0 && <><h3>{own.byStep}</h3><Bars rows={steps} language={language} /></>}
      {models.length > 0 && <><h3>{own.byModel}</h3><Bars rows={models} language={language} /></>}
      {worked.length > 0 && <><h3>{own.workedBy}</h3><ul>{worked.map((w, i) => <li key={i}>{workedWords(w, language)}</li>)}</ul></>}
    </>
  );
}

function Asked({ page, own, language }: { page: OrderPage; own: OrderWords; language: Language }): ReactNode {
  const { originalRequest, workOrder } = page.status;
  return (
    <div className="asked">
      <h3>{own.original}</h3>
      <p>{originalRequest}</p>
      {workOrder?.goal && <><h3>{own.goal}</h3><p lang="en">{workOrder.goal}</p></>}
      {workOrder?.workKind && <><h3>{own.kind}</h3><p>{kindWords(workOrder.workKind, language)}</p><p className="dim">{workOrder.workKind.reason}</p>{page.status.largeWork && <p className="dim">{largeWords(page.status.largeWork, language)}</p>}</>}
      {workOrder && workOrder.deliverables.length > 0 && <><h3>{own.delivers}</h3><ul>{workOrder.deliverables.map((d) => <li key={d.path}><code>{d.path}</code><span lang="en">{d.description}</span></li>)}</ul></>}
      {workOrder?.doNotTouch && workOrder.doNotTouch.length > 0 && <><h3>{own.untouched}</h3><ul>{workOrder.doNotTouch.map((what) => <li key={what}><code>{what}</code></li>)}</ul></>}
    </div>
  );
}

function Report({ report, own, language }: { report: DeliveryReport; own: OrderWords; language: Language }): ReactNode {
  const { timing, interventions } = report;
  const all = Date.parse(timing.closedAt) - Date.parse(timing.createdAt);
  const times = [['all', all], ['worked', timing.executionMs], ['you', timing.humanWaitMs], ['else', timing.hostWaitMs + timing.queueMs]] as const;
  const mine = (['approvals', 'clarifications', 'corrections'] as const).filter((part) => interventions[part] > 0);
  const unproven = report.unconfirmed ?? [];
  return (
    <div className="asked">
      <h3>{own.ended}</h3>
      <p lang="en">{report.reason}</p>
      <dl className="stage-facts">{times.filter(([name, ms]) => name === 'all' || ms > 999).map(([name, ms]) => <div key={name}><dt>{own.spent[name]}</dt><dd>{durationSaid(ms, language)}</dd></div>)}</dl>
      <h3>{own.yourPart}</h3>
      {mine.length === 0 ? <p>{own.noPart}</p> : <dl className="stage-facts">{mine.map((part) => <div key={part}><dt>{own.parts[part]}</dt><dd>{interventions[part]}</dd></div>)}</dl>}
      {report.tests && <><h3>{own.untested}</h3><p>{testsWords(report.tests, language)}</p></>}
      {report.modelsNotToBeHad && <><h3>{own.otherModel}</h3>{report.modelsNotToBeHad.map((m) => <p key={m.use}>{notToBeHadWords(m, language)}</p>)}</>}
      {unproven.length > 0 && <><h3>{own.unproven}</h3><ul>{unproven.map((point) => <li key={point.criterionId}><span lang="en">{point.expected}</span></li>)}</ul></>}
      {report.exceptions.length > 0 && <><h3>{own.unusual}</h3><ul>{report.exceptions.map((said) => <li key={said}><span lang="en">{said}</span></li>)}</ul></>}
    </div>
  );
}
