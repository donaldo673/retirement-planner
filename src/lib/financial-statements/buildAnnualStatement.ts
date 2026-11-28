import type {
  ProjectionResult,
  ProjectionYear,
  RetirementPlan,
} from "@/types/retirement";
import type {
  AnnualStatement,
  NetWorthReconciliation,
} from "@/types/financialStatements";
import { buildAccountMovements, buildPensionAnalysis } from "./buildAccountMovements";
import { buildBalanceSheet } from "./buildBalanceSheet";
import { buildProfitLossStatement } from "./buildProfitLossStatement";

function buildReconciliation(year: ProjectionYear): NetWorthReconciliation {
  const income = year.externalIncome;
  const taxes = year.tax.totalTax;
  const employerContributions =
    year.contributions.employerPensionContribution;
  const unreconciledDifference = year.reconciliation.netWorthDifference;

  return {
    openingNetWorth: year.reconciliation.openingNetWorth,
    income,
    investmentGrowth: year.investmentGrowth,
    employerContributions,
    taxes,
    spending: year.spending,
    mortgageInterest: year.mortgageInterest,
    unfundedShortfall: year.unfundedShortfall,
    unpaidMortgagePayment: year.unpaidMortgagePayment,
    closingNetWorth: year.netWorth,
    unreconciledDifference,
    isReconciled: year.reconciliation.isReconciled,
  };
}

function findYear(
  projection: ProjectionResult,
  age: number,
): ProjectionYear {
  const index = projection.yearlyResults.findIndex((year) => year.age === age);
  if (index < 0) {
    throw new RangeError(`No projection results are available for age ${age}.`);
  }

  const year = projection.yearlyResults[index];
  if (!year) {
    throw new Error(`Projection results are incomplete for age ${age}.`);
  }

  return year;
}

export function buildAnnualStatement(
  projection: ProjectionResult,
  plan: RetirementPlan,
  age: number,
): AnnualStatement {
  const year = findYear(projection, age);
  const balanceSheet = buildBalanceSheet(year, plan);
  const accountMovements = buildAccountMovements(year);

  return {
    age: year.age,
    periodStartAge: year.periodStartAge,
    taxYear: year.taxYear,
    isBaselineSnapshot: year.age === year.periodStartAge,
    profitLoss: buildProfitLossStatement(year, plan),
    balanceSheet,
    accountMovements,
    pensionAnalysis: buildPensionAnalysis(year),
    reconciliation: buildReconciliation(year),
    cashflowWaterfall: {
      grossIncome: year.externalIncome,
      tax: year.tax.totalTax,
      netIncome: year.externalIncome - year.tax.totalTax,
      plannedSpending: year.spending,
      mortgagePayments: year.totalMortgagePayments,
      netSurplusDeficit: year.operatingCashflow,
      accountWithdrawals: year.totalAccountWithdrawals,
      additionalPensionFunding: year.additionalPensionFunding,
      accountContributions: year.totalAccountContributions,
      unfundedCosts: year.unfundedCosts,
      closingDifference: year.reconciliation.cashflowDifference,
    },
  };
}
