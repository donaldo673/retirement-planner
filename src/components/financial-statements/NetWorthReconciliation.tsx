import type { NetWorthReconciliation as ReconciliationModel } from "@/types/financialStatements";
import {
  formatStatementCurrency,
  StatementLines,
  StatementPanel,
} from "./StatementPrimitives";

export function NetWorthReconciliation({
  reconciliation,
}: {
  reconciliation: ReconciliationModel;
}) {
  return (
    <StatementPanel
      description="A wealth bridge from opening to closing net worth. Account-to-account transfers cancel out; the shortfall line represents spending the model could not fund."
      title="Net Worth Reconciliation"
    >
      <StatementLines
        lines={[
          { label: "Opening net worth", amount: reconciliation.openingNetWorth },
          {
            label: "Employment and other income",
            amount: reconciliation.income,
          },
          {
            label: "Investment growth",
            amount: reconciliation.investmentGrowth,
          },
          {
            label: "Additional pension contributions",
            amount: reconciliation.employerContributions,
          },
          {
            label: "Taxes",
            amount: -reconciliation.taxes,
          },
          {
            label: "Spending",
            amount: -reconciliation.spending,
          },
          {
            label: "Mortgage interest",
            amount: -reconciliation.mortgageInterest,
          },
          {
            label: "Unfunded shortfall",
            amount: reconciliation.unfundedShortfall,
          },
          {
            label: "Unpaid mortgage retained as debt",
            amount: -reconciliation.unpaidMortgagePayment,
          },
          {
            label: "Closing net worth",
            amount: reconciliation.closingNetWorth,
            emphasis: "total",
          },
          {
            label: "Reconciliation difference",
            amount: reconciliation.unreconciledDifference,
          },
        ]}
      />
      <p
        className={`mt-3 rounded-lg px-3 py-2 text-xs ${
          reconciliation.isReconciled
            ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
            : "bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
        }`}
        role="status"
      >
        {reconciliation.isReconciled
          ? `Reconciled within £0.01. Difference: ${formatStatementCurrency(
              reconciliation.unreconciledDifference,
            )}.`
          : `The movement bridge does not reconcile within £0.01. Difference: ${formatStatementCurrency(
              reconciliation.unreconciledDifference,
            )}.`}
      </p>
    </StatementPanel>
  );
}
