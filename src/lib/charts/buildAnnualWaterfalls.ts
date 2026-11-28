import type {
  Assumptions,
  AnnualLedgerBalances,
  ProjectionYear,
  RetirementPlan,
} from "@/types/retirement";

export interface WaterfallDetail {
  label: string;
  value: number | string;
}

export type WaterfallTone =
  | "total"
  | "income"
  | "growth"
  | "expense"
  | "transfer"
  | "warning";

export interface WaterfallStep {
  id: string;
  label: string;
  amount: number;
  start: number;
  end: number;
  tone: WaterfallTone;
  details: WaterfallDetail[];
  note?: string;
}

export interface WaterfallAssetComponent {
  label: string;
  amount: number;
  color: string;
}

export interface AnnualWaterfallData {
  age: number;
  openingAssets: number;
  closingAssets: number;
  openingAssetComponents: WaterfallAssetComponent[];
  closingAssetComponents: WaterfallAssetComponent[];
  wealthSteps: WaterfallStep[];
  flowSteps: WaterfallStep[];
  wealthReconciliationDifference: number;
  flowReconciliationDifference: number;
}

const accountColors = {
  cash: "#0f172a",
  gia: "#1e3a8a",
  isa: "#2563eb",
  pension: "#60a5fa",
  other: "#93c5fd",
};

function getAssetComponents(
  balances: AnnualLedgerBalances,
): WaterfallAssetComponent[] {
  return [
    { label: "Cash reserve", amount: balances.cash, color: accountColors.cash },
    { label: "GIA", amount: balances.gia, color: accountColors.gia },
    { label: "ISA", amount: balances.isa, color: accountColors.isa },
    { label: "Pension", amount: balances.pension, color: accountColors.pension },
    {
      label: "Other assets",
      amount: balances.otherAssets,
      color: accountColors.other,
    },
  ];
}

function taxDetails(year: ProjectionYear, plan: RetirementPlan): WaterfallDetail[] {
  const details: WaterfallDetail[] = [
    { label: "Tax year", value: `${year.taxYear}/${String(year.taxYear + 1).slice(-2)}` },
    { label: "Jurisdiction", value: plan.taxSettings.jurisdiction },
  ];

  for (const person of ["person1", "person2"] as const) {
    if (
      person === "person2" &&
      plan.personalDetails.householdType !== "joint"
    ) {
      continue;
    }

    const tax = year.personTaxes[person];
    details.push({
      label: `${person === "person1" ? "Person 1" : "Person 2"} taxable income`,
      value: tax.taxableIncome,
    });
    const bands = year.personTaxBands[person];
    for (const band of bands) {
      details.push({
        label: `${person === "person1" ? "Person 1" : "Person 2"} ${band.label} band (${(band.rate * 100).toFixed(0)}%)`,
        value: `${Math.round(band.taxableIncome * 100) / 100} taxable · ${Math.round(band.taxDue * 100) / 100} tax`,
      });
    }
  }

  details.push(
    { label: "Income tax", value: year.tax.incomeTax },
    { label: "National Insurance", value: year.tax.nationalInsurance },
    { label: "Tax due in this step", value: year.tax.incomeTax + year.tax.nationalInsurance },
  );
  return details;
}

function spendingDetails(
  year: ProjectionYear,
  plan: RetirementPlan,
  classification: "essential" | "discretionary",
): WaterfallDetail[] {
  const isDiscretionary = classification === "discretionary";
  const details: WaterfallDetail[] = year.spendingItems
    .filter((item) => item.classification === classification)
    .map((item) => ({ label: item.name, value: item.amount }));

  if (isDiscretionary) {
    details.unshift({
      label: "Post-retirement adjustment",
      value: `${plan.spending.discretionarySpendingAdjustmentPercent}%`,
    });
  }
  return details;
}

function growthAssumptionDetails(
  openingValue: number,
  realReturn: number,
  inflationRate: number,
  nominalReturn: number,
  growthAmount: number,
): WaterfallDetail[] {
  return [
    { label: "Opening value", value: openingValue },
    { label: "Real growth assumption", value: `${(realReturn * 100).toFixed(2)}%` },
    { label: "Inflation assumption", value: `${(inflationRate * 100).toFixed(2)}%` },
    { label: "Nominal growth assumption", value: `${(nominalReturn * 100).toFixed(2)}%` },
    { label: "Growth amount", value: growthAmount },
  ];
}

function addTotalStep(
  steps: WaterfallStep[],
  id: string,
  label: string,
  amount: number,
  details: WaterfallDetail[],
): number {
  steps.push({
    id,
    label,
    amount,
    start: 0,
    end: amount,
    tone: "total",
    details,
  });
  return amount;
}

function addChangeStep(
  steps: WaterfallStep[],
  current: number,
  id: string,
  label: string,
  amount: number,
  tone: WaterfallTone,
  details: WaterfallDetail[],
  note?: string,
): number {
  const end = current + amount;
  steps.push({
    id,
    label,
    amount,
    start: current,
    end,
    tone,
    details,
    note,
  });
  return end;
}

function stepDetails(label: string, value: number): WaterfallDetail[] {
  return [{ label, value }];
}

export function buildAnnualWaterfalls(
  year: ProjectionYear,
  plan: RetirementPlan,
  effectiveAssumptions: Assumptions,
): AnnualWaterfallData {
  const openingAssets = year.reconciliation.openingAssets;
  const closingAssets = year.reconciliation.closingAssets;
  const wealthSteps: WaterfallStep[] = [];
  let wealthBalance = 0;
  const wealthChange = (
    id: string,
    label: string,
    amount: number,
    tone: WaterfallTone,
    details: WaterfallDetail[],
    note?: string,
  ) => {
    wealthBalance = addChangeStep(
      wealthSteps,
      wealthBalance,
      id,
      label,
      amount,
      tone,
      details,
      note,
    );
  };
  const pensionWithdrawals = year.withdrawals.pensionWithdrawal;
  const otherWithdrawals =
    year.withdrawals.cashWithdrawal +
    year.withdrawals.giaWithdrawal +
    year.withdrawals.isaWithdrawal;
  const accountContributions =
    year.contributions.isaContribution +
    year.contributions.giaContribution +
    year.contributions.pensionContribution;
  const standardMortgagePayment = Math.max(
    0,
    year.mortgagePayment - year.mortgageOverpayment,
  );
  const incomeAndEmployment =
    year.salaryIncome + year.secondSalaryIncome;
  const otherIncome =
    year.rentalIncome + year.otherIncome + year.statePensionIncome;

  wealthChange(
    "wealth-salary",
    "Salary and employment",
    incomeAndEmployment,
    "income",
    [
      { label: "Employment salary", value: year.salaryIncome },
      { label: "Second / post-retirement employment", value: year.secondSalaryIncome },
    ],
  );
  wealthChange(
    "wealth-other-income",
    "Other income",
    otherIncome,
    "income",
    [
      { label: "Rental income", value: year.rentalIncome },
      { label: "Other taxable income", value: year.otherIncome },
      { label: "State Pension", value: year.statePensionIncome },
    ],
  );
  wealthChange(
    "wealth-interest",
    "Interest income",
    year.interestIncome,
    year.interestIncome < 0 ? "expense" : "income",
    [
      { label: "GIA interest", value: year.investmentGrowthBreakdown.giaInterest },
      { label: "Cash interest", value: year.investmentGrowthBreakdown.cashInterest },
      { label: "Total interest", value: year.interestIncome },
    ],
  );
  wealthChange(
    "wealth-dividends",
    "GIA dividends",
    year.dividendIncome,
    year.dividendIncome < 0 ? "expense" : "income",
    stepDetails("GIA dividends", year.dividendIncome),
  );
  wealthChange(
    "wealth-pension-withdrawal",
    "Pension withdrawals",
    pensionWithdrawals,
    "transfer",
    stepDetails("Pension withdrawal", pensionWithdrawals),
    "A transfer from the pension account; the matching pension asset reduction is shown next.",
  );
  wealthChange(
    "wealth-other-withdrawals",
    "Cash, GIA and ISA withdrawals",
    otherWithdrawals,
    "transfer",
    [
      { label: "Cash reserve withdrawals", value: year.withdrawals.cashWithdrawal },
      { label: "GIA withdrawals", value: year.withdrawals.giaWithdrawal },
      { label: "ISA withdrawals", value: year.withdrawals.isaWithdrawal },
    ],
    "Account withdrawals are transfers and do not by themselves change total assets.",
  );
  wealthChange(
    "wealth-withdrawal-offset",
    "Assets withdrawn from accounts",
    -(pensionWithdrawals + otherWithdrawals),
    "transfer",
    [
      { label: "Pension assets reduced", value: -pensionWithdrawals },
      { label: "Other account assets reduced", value: -otherWithdrawals },
    ],
    "Offsets the withdrawal proceeds above so internal account transfers are not counted as new wealth.",
  );
  wealthChange(
    "wealth-employer-contributions",
    "Additional pension contributions",
    year.contributions.employerPensionContribution,
    "income",
    stepDetails(
      "Additional pension contribution",
      year.contributions.employerPensionContribution,
    ),
  );
  wealthChange(
    "wealth-contribution-funding",
    "Contributions funded",
    -accountContributions,
    "transfer",
    [
      { label: "ISA contributions", value: year.contributions.isaContribution },
      { label: "GIA investments", value: year.contributions.giaContribution },
      { label: "Pension contributions", value: year.contributions.pensionContribution },
    ],
    "Contributions reallocate wealth between accounts; the matching account credits follow.",
  );
  wealthChange(
    "wealth-contributions-credited",
    "Contributions credited to accounts",
    accountContributions,
    "transfer",
    [
      { label: "ISA contributions", value: year.contributions.isaContribution },
      { label: "GIA investments", value: year.contributions.giaContribution },
      { label: "Pension contributions", value: year.contributions.pensionContribution },
    ],
  );
  wealthChange(
    "wealth-income-tax",
    "Income tax",
    -(year.tax.incomeTax + year.tax.nationalInsurance),
    "expense",
    taxDetails(year, plan),
  );
  wealthChange(
    "wealth-gia-growth",
    "GIA investment growth",
    year.investmentGrowthBreakdown.giaCapitalGrowth,
    year.investmentGrowthBreakdown.giaCapitalGrowth < 0 ? "expense" : "growth",
    growthAssumptionDetails(
      year.openingBalances.gia,
      effectiveAssumptions.giaCapitalGrowthRealYield,
      effectiveAssumptions.inflationRate,
      year.nominalReturns.gia,
      year.investmentGrowthBreakdown.giaCapitalGrowth,
    ),
  );
  wealthChange(
    "wealth-cgt",
    "Capital Gains Tax",
    -year.tax.capitalGainsTax,
    "expense",
    [
      { label: "Realized capital gains", value: year.realizedCapitalGains },
      { label: "Capital Gains Tax due", value: year.tax.capitalGainsTax },
    ],
  );
  wealthChange(
    "wealth-isa-growth",
    "ISA investment growth",
    year.investmentGrowthBreakdown.isa,
    year.investmentGrowthBreakdown.isa < 0 ? "expense" : "growth",
    growthAssumptionDetails(
      year.openingBalances.isa,
      effectiveAssumptions.isaRealReturn,
      effectiveAssumptions.inflationRate,
      year.nominalReturns.isa,
      year.investmentGrowthBreakdown.isa,
    ),
  );
  wealthChange(
    "wealth-pension-growth",
    "Pension investment growth",
    year.investmentGrowthBreakdown.pension,
    year.investmentGrowthBreakdown.pension < 0 ? "expense" : "growth",
    growthAssumptionDetails(
      year.openingBalances.pension,
      effectiveAssumptions.pensionRealReturn,
      effectiveAssumptions.inflationRate,
      year.nominalReturns.pension,
      year.investmentGrowthBreakdown.pension,
    ),
  );
  wealthChange(
    "wealth-essential-spending",
    "Essential spending",
    -year.essentialSpending,
    "expense",
    spendingDetails(year, plan, "essential"),
  );
  wealthChange(
    "wealth-discretionary-spending",
    "Discretionary spending",
    -year.discretionarySpending,
    "expense",
    spendingDetails(year, plan, "discretionary"),
  );
  wealthChange(
    "wealth-mortgage-payment",
    "Mortgage payments",
    -standardMortgagePayment,
    "expense",
    [
      { label: "Mortgage interest", value: year.mortgageInterest },
      {
        label: "Capital repayment",
        value: standardMortgagePayment - year.mortgageInterest,
      },
      { label: "Standard payment", value: standardMortgagePayment },
    ],
  );
  wealthChange(
    "wealth-mortgage-overpayment",
    "Mortgage overpayments",
    -year.mortgageOverpayment,
    "expense",
    [
      { label: "Overpayment target", value: plan.mortgageConfiguration.annualMortgageOverpaymentTarget },
      { label: "Actual overpayment", value: year.mortgageOverpayment },
    ],
  );
  wealthChange(
    "wealth-gia-mortgage-repayment",
    "Mortgage repaid from GIA",
    -year.mortgageGIARepayment,
    "expense",
    [
      { label: "Opening mortgage balance", value: year.openingBalances.mortgage },
      { label: "GIA repayment", value: year.mortgageGIARepayment },
      { label: "Closing mortgage balance", value: year.mortgageBalance },
    ],
  );
  wealthChange(
    "wealth-unfunded-shortfall",
    "Unfunded shortfall",
    year.unfundedShortfall - year.unpaidMortgagePayment,
    "warning",
    stepDetails("Costs not funded by available resources, excluding unpaid mortgage", year.unfundedShortfall - year.unpaidMortgagePayment),
    "Unfunded costs are not an asset or income source; unpaid mortgage payments remain in the mortgage balance.",
  );

  const flowSteps: WaterfallStep[] = [];
  const operatingSurplus = year.operatingCashflow;
  let flowBalance = addChangeStep(
    flowSteps,
    0,
    "flow-operating-surplus",
    "Annual Net Surplus or Deficit",
    operatingSurplus,
    operatingSurplus < 0 ? "expense" : "total",
    [
      { label: "External income", value: year.externalIncome },
      { label: "Tax", value: -year.tax.totalTax },
      { label: "Spending", value: -year.spending },
      { label: "Mortgage payments", value: -year.totalMortgagePayments },
    ],
    "Operating cashflow before account withdrawals and contributions.",
  );
  const flowChange = (
    id: string,
    label: string,
    amount: number,
    tone: WaterfallTone,
    details: WaterfallDetail[],
    note?: string,
  ) => {
    flowBalance = addChangeStep(
      flowSteps,
      flowBalance,
      id,
      label,
      amount,
      tone,
      details,
      note,
    );
  };
  flowChange(
    "flow-cash-withdrawals",
    "Cash Reserve Withdrawals",
    year.withdrawals.cashWithdrawal,
    "income",
    stepDetails("Cash reserve drawn to meet a deficit", year.withdrawals.cashWithdrawal),
  );
  flowChange(
    "flow-gia-withdrawals",
    "GIA Withdrawals",
    year.withdrawals.giaWithdrawal,
    "income",
    stepDetails("GIA assets liquidated", year.withdrawals.giaWithdrawal),
  );
  flowChange(
    "flow-isa-withdrawals",
    "ISA Withdrawals",
    year.withdrawals.isaWithdrawal,
    "income",
    stepDetails("ISA assets withdrawn", year.withdrawals.isaWithdrawal),
  );
  flowChange(
    "flow-pension-withdrawals",
    "Pension Withdrawals",
    year.withdrawals.pensionWithdrawal,
    "income",
    [
      { label: "Gross pension drawdown", value: year.withdrawals.pensionWithdrawal },
      { label: "Taxable pension drawdown", value: year.taxablePensionDrawdown },
      { label: "Tax-free pension drawdown", value: year.pensionTaxFreeWithdrawals.person1 + year.pensionTaxFreeWithdrawals.person2 },
    ],
  );
  const cashUsedForAllocations = Math.max(
    0,
    -year.accountNetContributions.cash - year.withdrawals.cashWithdrawal,
  );
  flowChange(
    "flow-cash-used-for-allocations",
    "Cash used for allocations",
    cashUsedForAllocations,
    "income",
    [
      { label: "Opening cash reserve", value: year.openingBalances.cash },
      { label: "Cash used beyond current-year surplus", value: cashUsedForAllocations },
    ],
    "Includes existing cash used for contributions or overpayments; explicit deficit withdrawals are shown separately.",
  );
  flowChange(
    "flow-employer-contributions",
    "Additional pension contributions",
    year.contributions.employerPensionContribution,
    "income",
    stepDetails(
      "Additional pension contribution",
      year.contributions.employerPensionContribution,
    ),
  );
  flowChange(
    "flow-cash-funding",
    "Cash Reserve Funding",
    -year.accountContributions.cash,
    "expense",
    stepDetails(
      "Surplus retained in cash",
      year.accountContributions.cash,
    ),
  );
  flowChange(
    "flow-isa-contributions",
    "ISA Contributions",
    -year.contributions.isaContribution,
    "expense",
    [
      { label: "Actual contribution", value: year.contributions.isaContribution },
      { label: "Funded from surplus", value: year.contributions.isaContributionFunding.cash },
      { label: "Funded from GIA", value: year.contributions.isaContributionFunding.gia },
    ],
  );
  flowChange(
    "flow-gia-investments",
    "GIA Investments",
    -year.contributions.giaContribution,
    "expense",
    stepDetails("Actual GIA contribution", year.contributions.giaContribution),
  );
  flowChange(
    "flow-pension-contributions",
    "Pension Contributions",
    -year.contributions.pensionContribution,
    "expense",
    [
      {
        label: "Personal contributions",
        value:
          year.contributions.pensionContribution -
          year.contributions.employerPensionContribution,
      },
      {
        label: "Additional contributions",
        value: year.contributions.employerPensionContribution,
      },
    ],
  );
  flowChange(
    "flow-unfunded-shortfall",
    "Unfunded shortfall (not an asset source)",
    year.unfundedShortfall - year.unpaidMortgagePayment,
    "warning",
    stepDetails("Costs not covered by available resources, excluding unpaid mortgage", year.unfundedShortfall - year.unpaidMortgagePayment),
    "Unpaid mortgage payments remain in the mortgage balance rather than being treated as paid.",
  );
  addTotalStep(
    flowSteps,
    "flow-closing-zero",
    "Closing balance",
    flowBalance,
    stepDetails("Unallocated balance", flowBalance),
  );

  const netChange = closingAssets - openingAssets;
  const netChangeStep = addTotalStep(
    wealthSteps,
    "wealth-net-change",
    "Net change in wealth",
    netChange,
    [
      { label: "Opening assets", value: openingAssets },
      { label: "Closing assets", value: closingAssets },
      { label: "Annual change", value: netChange },
    ],
  );
  const wealthReconciliationDifference = wealthBalance - netChangeStep;
  const flowReconciliationDifference = flowBalance;

  return {
    age: year.age,
    openingAssets,
    closingAssets,
    openingAssetComponents: getAssetComponents(year.openingBalances),
    closingAssetComponents: getAssetComponents(year.closingBalances),
    wealthSteps,
    flowSteps,
    wealthReconciliationDifference,
    flowReconciliationDifference,
  };
}
