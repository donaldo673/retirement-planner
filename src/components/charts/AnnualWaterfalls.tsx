"use client";

import { useMemo, useState } from "react";
import { ChartCard } from "@/components/charts/ChartCard";
import {
  buildAnnualWaterfalls,
  type WaterfallAssetComponent,
  type WaterfallStep,
  type WaterfallTone,
} from "@/lib/charts/buildAnnualWaterfalls";
import { formatChartCurrency, formatCompactChartCurrency } from "@/lib/charts/formatChartCurrency";
import type { Assumptions, ProjectionYear, RetirementPlan } from "@/types/retirement";

interface AnnualWaterfallsProps {
  yearlyResults: ProjectionYear[];
  currentAge: number;
  plan: RetirementPlan;
  effectiveAssumptions: Assumptions;
}

interface WaterfallChartProps {
  title: string;
  description: string;
  steps: WaterfallStep[];
  selectedStepId?: string;
  onSelectStep: (step: WaterfallStep) => void;
  reconciliationDifference: number;
}

interface SelectedWaterfallStep {
  chart: "wealth" | "flow";
  stepId: string;
}

const toneColors: Record<WaterfallTone, string> = {
  total: "#2563eb",
  income: "#10b981",
  growth: "#10b981",
  expense: "#ef4444",
  transfer: "#64748b",
  warning: "#f59e0b",
};

function getStepColor(step: WaterfallStep): string {
  if (
    (step.tone === "income" || step.tone === "growth") &&
    step.amount < 0
  ) {
    return toneColors.expense;
  }
  return toneColors[step.tone];
}

function WaterfallChart({
  title,
  description,
  steps,
  selectedStepId,
  onSelectStep,
  reconciliationDifference,
}: WaterfallChartProps) {
  const width = Math.max(920, steps.length * 82);
  const height = 328;
  const left = 72;
  const right = 20;
  const top = 20;
  const bottom = 108;
  const plotBottom = height - bottom;
  const plotHeight = plotBottom - top;
  const values = steps.flatMap((step) => [step.start, step.end]);
  const minValue = Math.min(0, ...values);
  const maxValue = Math.max(0, ...values);
  const valueRange = maxValue - minValue || 1;
  const padding = valueRange * 0.08;
  const scaleMin = minValue - padding;
  const scaleMax = maxValue + padding;
  const scaleRange = scaleMax - scaleMin || 1;
  const y = (value: number) =>
    top + ((scaleMax - value) / scaleRange) * plotHeight;
  const barWidth = 42;
  const stepSpace = (width - left - right) / steps.length;
  const tickCount = 5;

  return (
    <ChartCard title={title} description={description}>
      <div className="overflow-x-auto pb-2">
        <svg
          aria-label={`${title} waterfall chart`}
          className="block"
          height={height}
          role="group"
          viewBox={`0 0 ${width} ${height}`}
          width={width}
        >
          {Array.from({ length: tickCount + 1 }, (_, index) => {
            const value =
              scaleMin + (scaleRange * index) / tickCount;
            const yPosition = y(value);
            return (
              <g key={`grid-${index}`}>
                <line
                  stroke="var(--chart-grid)"
                  strokeDasharray={Math.abs(value) < 0.01 ? undefined : "3 5"}
                  x1={left}
                  x2={width - right}
                  y1={yPosition}
                  y2={yPosition}
                />
                <text
                  fill="var(--chart-label)"
                  fontSize="10"
                  textAnchor="end"
                  x={left - 8}
                  y={yPosition + 3}
                >
                  {formatCompactChartCurrency(value)}
                </text>
              </g>
            );
          })}
          {steps.map((step, index) => {
            const x = left + index * stepSpace + (stepSpace - barWidth) / 2;
            const topValue = Math.max(step.start, step.end);
            const bottomValue = Math.min(step.start, step.end);
            const barTop = y(topValue);
            const barBottom = y(bottomValue);
            const isTotal = step.tone === "total";
            const rectY = isTotal ? y(Math.max(0, step.end)) : barTop;
            const rectBottom = isTotal ? y(Math.min(0, step.end)) : barBottom;
            const rectHeight = Math.max(1, rectBottom - rectY);
            const previousStep = steps[index - 1];
            const selected = step.id === selectedStepId;
            const color = getStepColor(step);

            return (
              <g
                aria-label={`${step.label}: ${formatChartCurrency(step.amount)}. Select to inspect calculation.`}
                aria-pressed={selected}
                className="cursor-pointer focus:outline-none"
                key={step.id}
                onClick={() => onSelectStep(step)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelectStep(step);
                  }
                }}
                role="button"
                tabIndex={0}
              >
                {previousStep && !isTotal && (
                  <line
                    stroke="#94a3b8"
                    strokeDasharray="2 3"
                    x1={left + (index - 1) * stepSpace + (stepSpace + barWidth) / 2}
                    x2={x}
                    y1={y(step.start)}
                    y2={y(step.start)}
                  />
                )}
                <rect
                  fill={color}
                  height={rectHeight}
                  opacity={selected ? 1 : 0.86}
                  rx="3"
                  stroke={selected ? "#0f172a" : "none"}
                  strokeWidth="2"
                  width={barWidth}
                  x={x}
                  y={rectY}
                />
                <text
                  fill="var(--chart-label)"
                  fontSize="10"
                  fontWeight={selected ? "700" : "400"}
                  textAnchor="end"
                  transform={`rotate(-48 ${x + barWidth / 2} ${plotBottom + 18})`}
                  x={x + barWidth / 2}
                  y={plotBottom + 18}
                >
                  {step.label}
                </text>
                <title>{`${step.label}: ${formatChartCurrency(step.amount)}`}</title>
              </g>
            );
          })}
          <line
            stroke="#64748b"
            strokeWidth="1.25"
            x1={left}
            x2={width - right}
            y1={y(0)}
            y2={y(0)}
          />
        </svg>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
        <LegendItem color={toneColors.total} label="Annual total / net movement" />
        <LegendItem color={toneColors.income} label="Income / growth" />
        <LegendItem color={toneColors.expense} label="Tax / spending / costs" />
        <LegendItem color={toneColors.transfer} label="Account transfer" />
        <LegendItem color={toneColors.warning} label="Unfunded gap" />
      </div>
      <p
        className={`mt-3 text-xs font-medium ${
          Math.abs(reconciliationDifference) <= 0.01
            ? "text-emerald-700 dark:text-emerald-300"
            : "text-amber-700 dark:text-amber-300"
        }`}
        role="status"
      >
        {Math.abs(reconciliationDifference) <= 0.01
          ? "Reconciles within £0.01."
          : `Does not reconcile: ${formatChartCurrency(reconciliationDifference)}.`}
      </p>
    </ChartCard>
  );
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ backgroundColor: color }} />
      {label}
    </span>
  );
}

function AssetComposition({
  title,
  components,
}: {
  title: string;
  components: WaterfallAssetComponent[];
}) {
  const total = components.reduce((sum, component) => sum + component.amount, 0);

  return (
    <div>
      <p className="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
        {title}: {formatChartCurrency(total)}
      </p>
      <div
        aria-label={`${title} breakdown`}
        className="flex h-3 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
        role="img"
      >
        {components.map((component) => (
          <span
            key={component.label}
            style={{
              backgroundColor: component.color,
              width: total > 0 ? `${(component.amount / total) * 100}%` : "0%",
            }}
            title={`${component.label}: ${formatChartCurrency(component.amount)}`}
          />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-600 dark:text-slate-300">
        {components.map((component) => (
          <span className="inline-flex items-center gap-1" key={component.label}>
            <span
              aria-hidden="true"
              className="size-2 rounded-sm"
              style={{ backgroundColor: component.color }}
            />
            {component.label}: {formatChartCurrency(component.amount)}
          </span>
        ))}
      </div>
    </div>
  );
}

function WaterfallDetails({
  selection,
  steps,
  age,
}: {
  selection: SelectedWaterfallStep | null;
  steps: { wealth: WaterfallStep[]; flow: WaterfallStep[] };
  age: number;
}) {
  const step = selection
    ? steps[selection.chart].find(({ id }) => id === selection.stepId)
    : undefined;

  return (
    <section
      aria-live="polite"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 dark:border-slate-800 dark:bg-slate-900"
      aria-labelledby="waterfall-details-heading"
    >
      <h3
        className="text-sm font-semibold text-slate-950 dark:text-white"
        id="waterfall-details-heading"
      >
        Calculation details
      </h3>
      {step ? (
        <>
          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
              {step.label} · age {age}
            </p>
            <p className="text-sm font-semibold tabular-nums text-slate-950 dark:text-white">
              {formatChartCurrency(step.amount)}
            </p>
          </div>
          {step.note && (
            <p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">
              {step.note}
            </p>
          )}
          {step.details.length > 0 && (
            <dl className="mt-3 grid gap-x-6 sm:grid-cols-2">
              {step.details.map((detail) => (
                <div
                  className="flex min-w-0 justify-between gap-3 border-t border-slate-100 py-2 dark:border-slate-800"
                  key={detail.label}
                >
                  <dt className="text-xs text-slate-600 dark:text-slate-300">
                    {detail.label}
                  </dt>
                  <dd className="shrink-0 text-right text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {typeof detail.value === "number"
                      ? formatChartCurrency(detail.value)
                      : detail.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </>
      ) : (
        <p className="mt-2 text-xs leading-5 text-slate-600 dark:text-slate-300">
          Select any bar in either waterfall to inspect its calculation and
          source values.
        </p>
      )}
    </section>
  );
}

export function AnnualWaterfalls({
  yearlyResults,
  currentAge,
  plan,
  effectiveAssumptions,
}: AnnualWaterfallsProps) {
  const [selectedAgeState, setSelectedAge] = useState<number | null>(null);
  const [selection, setSelection] = useState<SelectedWaterfallStep | null>(null);
  const firstProjectedYear =
    yearlyResults.find((year) => year.age > currentAge) ?? yearlyResults[0];
  const selectedAge =
    selectedAgeState !== null &&
    yearlyResults.some((year) => year.age === selectedAgeState)
      ? selectedAgeState
      : firstProjectedYear?.age ?? currentAge;
  const selectedIndex = yearlyResults.findIndex((year) => year.age === selectedAge);
  const year = yearlyResults[selectedIndex] ?? yearlyResults[0];
  const openingYear = yearlyResults[Math.max(0, selectedIndex - 1)] ?? year;
  const data = useMemo(
    () =>
      year
        ? buildAnnualWaterfalls(year, openingYear ?? year, plan, effectiveAssumptions)
        : null,
    [effectiveAssumptions, openingYear, plan, year],
  );

  if (!data) {
    return null;
  }

  const wealthSelectedId =
    selection?.chart === "wealth" ? selection.stepId : undefined;
  const flowSelectedId =
    selection?.chart === "flow" ? selection.stepId : undefined;

  return (
    <section
      aria-labelledby="annual-waterfalls-heading"
      className="mt-8 space-y-4"
    >
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700 dark:text-teal-300">
            Annual account movements
          </p>
          <h2
            className="mt-1 text-2xl font-semibold tracking-tight text-slate-950 dark:text-white"
            id="annual-waterfalls-heading"
          >
            Linked annual waterfalls
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-300">
            Both charts use the same selected year. Internal account transfers
            are shown separately from changes in total assets.
          </p>
        </div>
        <div className="min-w-36">
          <label
            className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300"
            htmlFor="waterfall-selected-age"
          >
            Selected year ending age
          </label>
          <select
            className="form-control"
            id="waterfall-selected-age"
            onChange={(event) => setSelectedAge(Number(event.target.value))}
            value={year.age}
          >
            {yearlyResults.map((result) => (
              <option key={result.age} value={result.age}>
                Age {result.age}
              </option>
            ))}
          </select>
        </div>
      </header>

      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard
          className="xl:col-span-2"
          title="Opening and Closing Asset Mix"
          description="Opening and closing total assets are split by account. Other modeled assets are included so the totals reconcile."
        >
          <div className="grid gap-5">
            <AssetComposition
              components={data.openingAssetComponents}
              title="Opening assets"
            />
            <AssetComposition
              components={data.closingAssetComponents}
              title="Closing assets"
            />
          </div>
        </ChartCard>
        <WaterfallChart
          description="Follow each income, growth, tax, spending, and account movement from a zero baseline to the annual change in wealth. Opening and closing balances are shown above."
          onSelectStep={(step) =>
            setSelection({ chart: "wealth", stepId: step.id })
          }
          reconciliationDifference={data.wealthReconciliationDifference}
          selectedStepId={wealthSelectedId}
          steps={data.wealthSteps}
          title="Wealth Movement"
        />
        <WaterfallChart
          description="See operating surplus or deficit funded by withdrawals, then allocated to reserve, investment accounts, and mortgage overpayments."
          onSelectStep={(step) => setSelection({ chart: "flow", stepId: step.id })}
          reconciliationDifference={data.flowReconciliationDifference}
          selectedStepId={flowSelectedId}
          steps={data.flowSteps}
          title="Surplus / Deficit Flow"
        />
      </div>
      <WaterfallDetails
        age={data.age}
        selection={selection}
        steps={{ wealth: data.wealthSteps, flow: data.flowSteps }}
      />
    </section>
  );
}
