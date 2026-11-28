import type {
  ProjectionYear,
  AnnualLedgerBalances,
  RetirementPlan,
} from "@/types/retirement";
import type {
  BalanceSheet,
  BalanceSheetPosition,
} from "@/types/financialStatements";

function buildPosition(
  balances: AnnualLedgerBalances,
  age: number,
  netWorth: number,
  plan: RetirementPlan,
): BalanceSheetPosition {
  const assets = {
    cash: balances.cash,
    isa: balances.isa,
    pension: balances.pension,
    gia: balances.gia,
    otherAssets: balances.otherAssets,
  };

  return {
    age,
    assets: {
      ...assets,
      totalProjectedAssets: Object.values(assets).reduce(
        (total, amount) => total + amount,
        0,
      ),
      propertyMemoValue: plan.propertyInformation.estimatedValue,
    },
    liabilities: {
      mortgage: balances.mortgage,
      otherDebt: null,
      totalModeledLiabilities: balances.mortgage,
    },
    netWorth,
  };
}

export function buildBalanceSheet(
  closingYear: ProjectionYear,
  plan: RetirementPlan,
): BalanceSheet {
  return {
    opening: buildPosition(
      closingYear.openingBalances, closingYear.periodStartAge,
      closingYear.reconciliation.openingNetWorth, plan,
    ),
    closing: buildPosition(
      closingYear.closingBalances, closingYear.age,
      closingYear.reconciliation.closingNetWorth, plan,
    ),
    notes: [
      "Property is shown at its entered value as a memo item only; it is not included in projected assets or net worth and is not grown over time.",
      "Other debt is not represented in the existing retirement projection.",
    ],
  };
}
