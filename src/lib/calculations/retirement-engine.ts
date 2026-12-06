import type {
  Assumptions,
  AccountProjectionBreakdown,
  AnnualLedgerBalances,
  AnnualSpendingItem,
  AccountType,
  ContributionBreakdown,
  InvestmentGrowthBreakdown,
  ProjectionResult,
  ProjectionYear,
  RetirementPlan,
  RetirementSummary,
  ScenarioType,
  AnnualPersonIncome,
  PersonKey,
  TaxInputs,
  TaxResult,
  WithdrawalBreakdown,
  WithdrawalSource,
} from "@/types/retirement";
import {
  calculateUkTax,
  calculateTaxBandUsage,
  calculateMarginalEmploymentTaxRates,
  CURRENT_UK_TAX_YEAR,
  STANDARD_PENSION_LUMP_SUM_ALLOWANCE,
  higherRateThreshold,
  pensionAnnualAllowance,
} from "./uk-tax";
import { getAssumedFutureMortgageRate } from "../mortgages/mortgagePreview";

// Core calculation engine for retirement projections
// Handles: investment growth, contributions, withdrawals, taxes, and financial milestones

// Time and monetary constants
const MONTHS_PER_YEAR = 12;
const MONEY_EPSILON = 0.000001;
const SMALL_ESTATE_THRESHOLD = 50_000;
const FINANCIAL_INDEPENDENCE_MULTIPLE = 25;
const ANNUAL_ISA_ALLOWANCE = 20_000;
const ANNUAL_PENSION_ALLOWANCE = 60_000;
const MINIMUM_PENSION_CONTRIBUTION_FOR_TAX_RELIEF = 3_600;

const SCENARIO_RETURN_ADJUSTMENTS: Record<ScenarioType, number> = {
  conservative: -0.02,
  expected: 0,
  optimistic: 0.02,
};

// Account balance snapshot for a point in time
// Tracks individual holdings by person for tax-advantaged accounts and collective for taxable accounts
interface AccountBalances {
  isa: Record<PersonKey, number>;
  pension: Record<PersonKey, number>;
  gia: number;
  giaCostBasis: number;
  cash: number;
}

// Mortgage state for a single projection year
interface MortgageYear {
  balance: number;
  payment: number;
  interest: number;
}

// Annual income components for one person
interface AnnualIncome {
  age: number;
  salary: number;
  secondSalary: number;
  rental: number;
  other: number;
  statePension: number;
}

// Investment income breakdown by type
interface InvestmentIncome {
  interest: number;
  dividends: number;
  capitalGrowth: number;
  totalGrowth: number;
  byAccount: AccountProjectionBreakdown;
  breakdown: InvestmentGrowthBreakdown;
}

// Validation helpers for input constraints
function assertFiniteNonNegative(label: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite, non-negative number.`);
  }
}

// Validates annual return rates (can be negative but not less than -100%)
function assertAnnualRate(label: string, value: number): void {
  if (!Number.isFinite(value) || value < -1) {
    throw new RangeError(`${label} must be a finite rate greater than or equal to -100%.`);
  }
}

// Validates age inputs (must be whole numbers)
function assertAge(label: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative whole number.`);
  }
}

// Comprehensive input validation for retirement plan
// Ensures all ages, amounts, and rates are within valid ranges
// Validates plan structure (joint vs single, age progression, account priorities)
export function validateRetirementPlan(plan: RetirementPlan): void {
  const { personalDetails, people, assets, spending, assumptions, taxSettings } =
    plan;
  const currentAge = people.person1.income.currentAge;

  assertAge("Retirement age", personalDetails.retirementAge);
  assertAge("Partner retirement delay", personalDetails.partnerRetirementDelayYears);
  if (personalDetails.partnerRetirementDelayYears > 120) {
    throw new RangeError("Partner retirement delay must not exceed 120 years.");
  }
  assertAge("Life expectancy", personalDetails.lifeExpectancy);
  if (typeof taxSettings.usePensionTaxFreeCash !== "boolean") {
    throw new RangeError("Choose whether pension tax-free cash is enabled.");
  }
  for (const person of ["person1", "person2"] as const) {
    assertFiniteNonNegative(
      `${person} pension tax-free cash already taken`,
      taxSettings.pensionTaxFreeCashAlreadyTaken[person],
    );
  }
  assertFiniteNonNegative(
    "Post-retirement discretionary spending adjustment",
    spending.discretionarySpendingAdjustmentPercent,
  );
  if (
    spending.discretionarySpendingAdjustmentPercent < 70 ||
    spending.discretionarySpendingAdjustmentPercent > 130
  ) {
    throw new RangeError(
      "Post-retirement discretionary spending adjustment must be between 70% and 130%.",
    );
  }
  assertAge("Mortgage end age", assets.mortgage.mortgageEndAge);
  for (const personKey of ["person1", "person2"] as const) {
    const person = people[personKey];
    const { income: personIncome, assets: personAssets } = person;
    assertAge(`${personKey} current age`, personIncome.currentAge);
    assertAge(`${personKey} State Pension age`, personIncome.statePensionAge);
    assertAge(
      `${personKey} second / post retirement employment start age`,
      personIncome.secondEmployment.startAge,
    );
    assertAge(
      `${personKey} second / post retirement employment end age`,
      personIncome.secondEmployment.endAge,
    );
    assertFiniteNonNegative(`${personKey} ISA value`, personAssets.isa.currentValue);
    assertFiniteNonNegative(
      `${personKey} ISA monthly contribution`,
      personAssets.isa.monthlyContribution,
    );
    assertFiniteNonNegative(
      `${personKey} pension value`,
      personAssets.pension.currentValue,
    );
    if (
      !Number.isFinite(personAssets.pension.employerContributionPercent) ||
      personAssets.pension.employerContributionPercent < 0 ||
      personAssets.pension.employerContributionPercent > 1
    ) {
      throw new RangeError(`${personKey} pension contribution percentage must be between 0 and 100%.`);
    }
    assertFiniteNonNegative(
      `${personKey} pension monthly contribution`,
      personAssets.pension.monthlyContribution,
    );
    assertFiniteNonNegative(
      `${personKey} salary`,
      personIncome.employment.currentSalary,
    );
    assertFiniteNonNegative(
      `${personKey} second / post retirement employment salary`,
      personIncome.secondEmployment.currentSalary,
    );
    assertFiniteNonNegative(
      `${personKey} rental taxable profit`,
      personIncome.otherIncome.rentalIncome,
    );
    assertFiniteNonNegative(
      `${personKey} other taxable income`,
      personIncome.otherIncome.otherIncome,
    );
    assertFiniteNonNegative(
      `${personKey} State Pension amount`,
      personIncome.statePension.annualAmount,
    );
    assertAnnualRate(
      `${personKey} annual salary growth rate`,
      personIncome.employment.annualSalaryGrowthRate,
    );
    assertAnnualRate(
      `${personKey} second / post retirement employment salary growth rate`,
      personIncome.secondEmployment.annualSalaryGrowthRate,
    );
    if (
      personIncome.secondEmployment.startAge >
      personIncome.secondEmployment.endAge
    ) {
      throw new RangeError(
        `${personKey} second / post retirement employment start age must not exceed its end age.`,
      );
    }
  }
  if (
    ![
      "england",
      "scotland",
      "wales",
      "northern-ireland",
    ].includes(plan.taxSettings.jurisdiction)
  ) {
    throw new RangeError("Choose a supported UK tax jurisdiction.");
  }

  if (
    currentAge >= personalDetails.retirementAge ||
    personalDetails.retirementAge >= personalDetails.lifeExpectancy
  ) {
    throw new RangeError(
      "A valid plan requires current age < retirement age < life expectancy.",
    );
  }

  assertFiniteNonNegative("GIA value", assets.gia.currentValue);
  assertFiniteNonNegative("GIA cost basis", assets.gia.costBasis);
  assertFiniteNonNegative("GIA monthly contribution", assets.gia.monthlyContribution);
  assertFiniteNonNegative("Cash value", assets.cash.currentValue);
  assertFiniteNonNegative(
    "Minimum cash reserve",
    taxSettings.minimumCashReserve,
  );
  assertFiniteNonNegative("Other assets value", assets.otherAssets.currentValue);
  assertFiniteNonNegative("Mortgage balance", assets.mortgage.outstandingBalance);
  assertFiniteNonNegative("Mortgage monthly payment", assets.mortgage.monthlyPayment);
  assertFiniteNonNegative("Mortgage interest rate", assets.mortgage.interestRate);
  assertAnnualRate("ISA real return", assumptions.isaRealReturn);
  assertAnnualRate("Pension real return", assumptions.pensionRealReturn);
  assertAnnualRate("GIA interest real yield", assumptions.giaInterestRealYield);
  assertAnnualRate("GIA dividend real yield", assumptions.giaDividendRealYield);
  assertAnnualRate(
    "GIA capital growth real yield",
    assumptions.giaCapitalGrowthRealYield,
  );
  assertAnnualRate("Cash interest real yield", assumptions.cashInterestRealYield);
  assertAnnualRate("Inflation rate", assumptions.inflationRate);
  const bucketIds = new Set<string>();
  for (const bucket of spending.buckets) {
    if (!bucket.id.trim() || !bucket.name.trim() || bucketIds.has(bucket.id)) {
      throw new RangeError("Spending buckets must have unique IDs and non-empty names.");
    }
    bucketIds.add(bucket.id);
    assertFiniteNonNegative(`${bucket.name} annual amount`, bucket.annualAmount);
    assertAnnualRate(`${bucket.name} inflation rate`, bucket.inflationRate);
    assertAge(`${bucket.name} start age`, bucket.startAge);
    assertAge(`${bucket.name} end age`, bucket.endAge);
    if (bucket.startAge > bucket.endAge) {
      throw new RangeError(`${bucket.name} start age must not exceed its end age.`);
    }
  }

  const requiredAccounts: AccountType[] = ["cash", "gia", "isa", "pension"];
  for (const [label, priority] of [
    ["Accumulation priority", taxSettings.accumulationPriority],
    ["Withdrawal priority", taxSettings.withdrawalPriority],
  ] as const) {
    if (
      priority.length !== requiredAccounts.length ||
      new Set(priority).size !== requiredAccounts.length ||
      requiredAccounts.some((account) => !priority.includes(account))
    ) {
      throw new RangeError(
        `${label} must contain cash, GIA, ISA, and pension exactly once.`,
      );
    }
  }
}

// Applies scenario adjustments (conservative/expected/optimistic) to investment return assumptions
// Scenario adjustments are uniformly applied across all asset classes
function applyScenario(
  assumptions: Assumptions,
  scenario: ScenarioType,
): Assumptions {
  const adjustment = SCENARIO_RETURN_ADJUSTMENTS[scenario];
  const effectiveAssumptions: Assumptions = {
    ...assumptions,
    isaRealReturn: assumptions.isaRealReturn + adjustment,
    pensionRealReturn: assumptions.pensionRealReturn + adjustment,
    giaInterestRealYield: assumptions.giaInterestRealYield + adjustment,
    giaDividendRealYield: assumptions.giaDividendRealYield + adjustment,
    giaCapitalGrowthRealYield:
      assumptions.giaCapitalGrowthRealYield + adjustment,
    cashInterestRealYield: assumptions.cashInterestRealYield + adjustment,
  };

  assertAnnualRate("Scenario ISA real return", effectiveAssumptions.isaRealReturn);
  assertAnnualRate(
    "Scenario pension real return",
    effectiveAssumptions.pensionRealReturn,
  );
  assertAnnualRate(
    "Scenario GIA interest real yield",
    effectiveAssumptions.giaInterestRealYield,
  );
  assertAnnualRate(
    "Scenario GIA dividend real yield",
    effectiveAssumptions.giaDividendRealYield,
  );
  assertAnnualRate(
    "Scenario GIA capital growth real yield",
    effectiveAssumptions.giaCapitalGrowthRealYield,
  );
  assertAnnualRate(
    "Scenario cash interest real yield",
    effectiveAssumptions.cashInterestRealYield,
  );

  return effectiveAssumptions;
}

function calculateSpending(plan: RetirementPlan, age: number): number {
  return plan.spending.buckets.reduce((total, bucket) => {
    if (age < bucket.startAge || age > bucket.endAge) {
      return total;
    }

      const yearsInflated = age - bucket.startAge;
      const categorySpending =
        bucket.annualAmount * (1 + bucket.inflationRate) ** yearsInflated;
      const adjustedSpending =
        bucket.classification === "discretionary" &&
        age >= plan.personalDetails.retirementAge
          ? categorySpending *
            (plan.spending.discretionarySpendingAdjustmentPercent / 100)
          : categorySpending;
      total.items.push({
        name: bucket.name,
        classification: bucket.classification,
        amount: adjustedSpending,
      });
      if (bucket.classification === "discretionary") {
        total.discretionary += adjustedSpending;
      } else {
        total.essential += adjustedSpending;
      }
      return total;
    },
    { essential: 0, discretionary: 0, items: [] as AnnualSpendingItem[] },
  );
}

function calculateSpending(plan: RetirementPlan, age: number): number {
  const spending = calculateSpendingBreakdown(plan, age);
  return spending.essential + spending.discretionary;
}

// Calculates one person's annual income components (salary, state pension, rental, etc)
// Applies salary growth and state pension eligibility based on age milestones
function calculatePersonAnnualIncome(
  plan: RetirementPlan,
  personKey: PersonKey,
  yearsFromToday: number,
): AnnualIncome {
  const { income } = plan.people[personKey];
  const age = income.currentAge + yearsFromToday;
  const retirementYear =
    plan.personalDetails.retirementAge -
    plan.people.person1.income.currentAge +
    (personKey === "person2" ? plan.personalDetails.partnerRetirementDelayYears : 0);
  const inflationFactor =
    (1 + plan.assumptions.inflationRate) ** yearsFromToday;
  const salary =
    yearsFromToday < retirementYear
      ? income.employment.currentSalary *
        (1 + income.employment.annualSalaryGrowthRate) ** yearsFromToday
      : 0;
  const secondEmploymentStartAge = income.secondEmployment.startAtRetirementAge
    ? income.currentAge + retirementYear
    : income.secondEmployment.startAge;
  const secondSalary =
    age >= secondEmploymentStartAge &&
    age < income.secondEmployment.endAge
      ? income.secondEmployment.currentSalary *
        (1 + income.secondEmployment.annualSalaryGrowthRate) ** yearsFromToday
      : 0;
  const statePension =
    age >= income.statePensionAge
      ? income.statePension.annualAmount * inflationFactor
      : 0;

  return {
    age,
    salary,
    secondSalary,
    rental: income.otherIncome.rentalIncome * inflationFactor,
    other: income.otherIncome.otherIncome * inflationFactor,
    statePension,
  };
}

// Calculates annual income for both people (single or joint household)
// Returns zero for person2 if household type is single
function calculateAnnualIncome(
  plan: RetirementPlan,
  yearsFromToday: number,
): Record<PersonKey, AnnualIncome> {
  const person2Income =
    plan.personalDetails.householdType === "joint"
      ? calculatePersonAnnualIncome(plan, "person2", yearsFromToday)
      : {
          age: plan.people.person2.income.currentAge + yearsFromToday,
          salary: 0,
          secondSalary: 0,
          rental: 0,
          other: 0,
          statePension: 0,
        };
  return {
    person1: calculatePersonAnnualIncome(plan, "person1", yearsFromToday),
    person2: person2Income,
  };
}

function calculateEmployerPensionContributions(
  plan: RetirementPlan,
  annualIncome: Record<PersonKey, AnnualIncome>,
  investmentIncome: InvestmentIncome,
  withdrawals: WithdrawalBreakdown,
  remainingTaxFreeAllowance: Record<PersonKey, number>,
): Record<PersonKey, number> {
  const contributionFor = (person: PersonKey): number => {
    const income = annualIncome[person];
    const requested =
      (income.salary + income.secondSalary) *
      plan.people[person].assets.pension.employerContributionPercent;
    const thresholdIncome =
      income.salary + income.secondSalary + income.rental + income.other +
      income.statePension + withdrawals.byPerson[person].pensionWithdrawal -
      taxFreePensionWithdrawal(plan, person, withdrawals, remainingTaxFreeAllowance) +
      (person === "person1"
        ? Math.max(0, investmentIncome.interest) +
          Math.max(0, investmentIncome.dividends)
        : 0);
    if (requested <= pensionAnnualAllowance(thresholdIncome, requested)) {
      return requested;
    }
    let low = 0;
    let high = requested;
    for (let iteration = 0; iteration < 48; iteration += 1) {
      const midpoint = (low + high) / 2;
      if (midpoint <= pensionAnnualAllowance(thresholdIncome, midpoint)) {
        low = midpoint;
      } else {
        high = midpoint;
      }
    }
    return low;
  };
  return {
    person1: contributionFor("person1"),
    person2: plan.personalDetails.householdType === "joint"
      ? contributionFor("person2")
      : 0,
  };
}

// Sums a specific income field across both household members
function sumAnnualIncome(
  income: Record<PersonKey, AnnualIncome>,
  field: "salary" | "secondSalary" | "rental" | "other" | "statePension",
): number {
  return income.person1[field] + income.person2[field];
}

// Calculates mortgage balance and payment for one year
// Applies lump sum overpayment (usually at start of year), then monthly payments and interest
// Returns zero balance and pays off remainder if mortgage should end this year
function calculateMortgageYear(
  mortgageBalance: number,
  plan: RetirementPlan,
  periodStartAge: number,
): MortgageYear {
  const mortgage = plan.assets.mortgage;
  if (mortgageBalance <= MONEY_EPSILON) {
    return { balance: 0, payment: 0, interest: 0 };
  }

  let balance = mortgageBalance;
  let payment = 0;
  let interest = 0;
  const annualRate =
    periodStartAge >= mortgage.mortgageEndAge
      ? getAssumedFutureMortgageRate(mortgage, plan.mortgageConfiguration)
      : mortgage.interestRate;
  const monthlyRate = annualRate / MONTHS_PER_YEAR;

  for (let month = 0; month < MONTHS_PER_YEAR && balance > MONEY_EPSILON; month += 1) {
    const monthlyInterest = balance * monthlyRate;
    balance += monthlyInterest;
    interest += monthlyInterest;
    const monthlyPayment = Math.min(balance, mortgage.monthlyPayment);
    balance -= monthlyPayment;
    payment += monthlyPayment;
  }

  return {
    balance: balance <= MONEY_EPSILON ? 0 : balance,
    payment,
    interest,
  };
}

// Calculates current net worth from input plan
// Sums all assets and subtracts mortgage (excludes projected growth)
function calculateCurrentNetWorth(plan: RetirementPlan): number {
  const { assets } = plan;
  const person2Assets =
    plan.personalDetails.householdType === "joint"
      ? plan.people.person2.assets.isa.currentValue +
        plan.people.person2.assets.pension.currentValue
      : 0;
  return (
    plan.people.person1.assets.isa.currentValue +
    plan.people.person1.assets.pension.currentValue +
    person2Assets +
    assets.gia.currentValue +
    assets.cash.currentValue +
    assets.otherAssets.currentValue -
    assets.mortgage.outstandingBalance
  );
}

// Sums total value across all invested (non-cash) accounts
function calculateInvestedAssets(balances: AccountBalances): number {
  return (
    balances.isa.person1 +
    balances.isa.person2 +
    balances.pension.person1 +
    balances.pension.person2 +
    balances.gia
  );
}

// Calculates net worth from account balances at a projection point
// Net worth = all assets - mortgage balance
function calculateNetWorth(
  balances: AccountBalances,
  otherAssetsValue: number,
  mortgageBalance: number,
): number {
  return (
    balances.isa.person1 +
    balances.isa.person2 +
    balances.pension.person1 +
    balances.pension.person2 +
    balances.gia +
    balances.cash +
    otherAssetsValue -
    mortgageBalance
  );
}

// Factory functions to create zero-initialized data structures
// Used to create clean snapshots or intermediate calculation results

function createZeroContributions(): ContributionBreakdown {
  return {
    isaContribution: 0,
    isaContributionFunding: { cash: 0, gia: 0 },
    pensionContribution: 0,
    employerPensionContribution: 0,
    giaContribution: 0,
    byPerson: {
      person1: {
        isaContribution: 0,
        pensionContribution: 0,
        employerPensionContribution: 0,
      },
      person2: {
        isaContribution: 0,
        pensionContribution: 0,
        employerPensionContribution: 0,
      },
    },
  };
}

function createZeroWithdrawals(): WithdrawalBreakdown {
  return {
    cashWithdrawal: 0,
    giaWithdrawal: 0,
    isaWithdrawal: 0,
    pensionWithdrawal: 0,
    byPerson: {
      person1: { isaWithdrawal: 0, pensionWithdrawal: 0 },
      person2: { isaWithdrawal: 0, pensionWithdrawal: 0 },
    },
  };
}

function createZeroTaxResult(): TaxResult {
  return {
    grossIncome: 0,
    personalAllowance: 0,
    taxableIncome: 0,
    incomeTax: 0,
    nationalInsurance: 0,
    capitalGainsTax: 0,
    totalTax: 0,
  };
}

function createZeroPersonIncome(age: number): AnnualPersonIncome {
  return {
    age,
    salaryIncome: 0,
    secondSalaryIncome: 0,
    rentalIncome: 0,
    otherIncomeAmount: 0,
    statePensionIncome: 0,
    interestIncome: 0,
    dividendIncome: 0,
    pensionDrawdownIncome: 0,
    realizedCapitalGains: 0,
    totalIncome: 0,
  };
}

// Sums a numeric value across both household members
function sumPersonValues(values: Record<PersonKey, number>): number {
  return values.person1 + values.person2;
}

function ledgerBalances(
  balances: AccountBalances,
  otherAssets: number,
  mortgage: number,
): AnnualLedgerBalances {
  return {
    cash: balances.cash,
    gia: balances.gia,
    isa: sumPersonValues(balances.isa),
    pension: sumPersonValues(balances.pension),
    otherAssets,
    mortgage,
  };
}

// Creates a year snapshot with zero-initialized projection data
// Merges defaults with any provided partial overrides
// Used as a template for each year's projection
function createSnapshot(
  age: number,
  periodStartAge: number,
  taxYear: number,
  balances: AccountBalances,
  otherAssetsValue: number,
  mortgageBalance: number,
  personAges: Record<PersonKey, number>,
  assumptions: Assumptions,
  remainingTaxFreeAllowance: Record<PersonKey, number>,
  values: Partial<ProjectionYear> = {},
): ProjectionYear {
  const accountBalances = ledgerBalances(balances, otherAssetsValue, mortgageBalance);
  const emptyAccounts = { cash: 0, gia: 0, isa: 0, pension: 0 };
  return {
    age,
    periodStartAge,
    taxYear,
    openingBalances: { ...accountBalances },
    closingBalances: { ...accountBalances },
    accountContributions: { ...emptyAccounts },
    accountWithdrawals: { ...emptyAccounts },
    nominalReturns: {
      cash: realYieldToNominal(assumptions.cashInterestRealYield, assumptions.inflationRate),
      gia: realYieldToNominal(assumptions.giaCapitalGrowthRealYield, assumptions.inflationRate),
      isa: realYieldToNominal(assumptions.isaRealReturn, assumptions.inflationRate),
      pension: realYieldToNominal(assumptions.pensionRealReturn, assumptions.inflationRate),
    },
    externalIncome: 0,
    additionalPensionFunding: 0,
    totalAccountContributions: 0,
    totalAccountWithdrawals: 0,
    unfundedCosts: 0,
    totalMortgagePayments: 0,
    operatingCashflow: 0,
    reconciliation: {
      openingAssets: accountBalances.cash + accountBalances.gia + accountBalances.isa +
        accountBalances.pension + accountBalances.otherAssets,
      closingAssets: accountBalances.cash + accountBalances.gia + accountBalances.isa +
        accountBalances.pension + accountBalances.otherAssets,
      openingNetWorth: calculateNetWorth(balances, otherAssetsValue, mortgageBalance),
      closingNetWorth: calculateNetWorth(balances, otherAssetsValue, mortgageBalance),
      cashflowDifference: 0,
      assetDifference: 0,
      mortgageDifference: 0,
      netWorthDifference: 0,
      accountDifferences: { ...emptyAccounts },
      isReconciled: true,
    },
    salaryIncome: 0,
    secondSalaryIncome: 0,
    rentalIncome: 0,
    otherIncome: 0,
    statePensionIncome: 0,
    interestIncome: 0,
    dividendIncome: 0,
    pensionDrawdownIncome: 0,
    taxablePensionDrawdown: 0,
    pensionTaxFreeWithdrawals: { person1: 0, person2: 0 },
    remainingPensionTaxFreeAllowance: { ...remainingTaxFreeAllowance },
    realizedCapitalGains: 0,
    totalIncome: 0,
    tax: createZeroTaxResult(),
    personIncomes: {
      person1: createZeroPersonIncome(personAges.person1),
      person2: createZeroPersonIncome(personAges.person2),
    },
    personTaxes: {
      person1: createZeroTaxResult(),
      person2: createZeroTaxResult(),
    },
    personTaxBands: { person1: [], person2: [] },
    personMarginalTaxRates: { person1: null, person2: null },
    spending: 0,
    essentialSpending: 0,
    discretionarySpending: 0,
    spendingItems: [],
    mortgagePayment: 0,
    mortgageInterest: 0,
    mortgageOverpayment: 0,
    mortgageGIARepayment: 0,
    mortgageBalance,
    contributions: createZeroContributions(),
    withdrawals: createZeroWithdrawals(),
    unfundedShortfall: 0,
    unpaidMortgagePayment: 0,
    accountNetContributions: {
      isa: 0,
      pension: 0,
      gia: 0,
      cash: 0,
    },
    accountInvestmentIncome: {
      isa: 0,
      pension: 0,
      gia: 0,
      cash: 0,
    },
    investmentGrowthBreakdown: {
      isa: 0,
      pension: 0,
      giaInterest: 0,
      giaDividends: 0,
      giaCapitalGrowth: 0,
      cashInterest: 0,
    },
    investmentGrowth: 0,
    netCashflow: 0,
    isaValue: sumPersonValues(balances.isa),
    pensionValue: sumPersonValues(balances.pension),
    personIsaValues: { ...balances.isa },
    personPensionValues: { ...balances.pension },
    giaValue: balances.gia,
    giaCostBasis: balances.giaCostBasis,
    cashValue: balances.cash,
    otherAssetsValue,
    totalInvestedAssets: calculateInvestedAssets(balances),
    netWorth: calculateNetWorth(balances, otherAssetsValue, mortgageBalance),
    ...values,
  };
}

function finaliseLedger(
  year: ProjectionYear,
  opening: AccountBalances,
  openingMortgage: number,
): ProjectionYear {
  const openingBalances = ledgerBalances(opening, year.otherAssetsValue, openingMortgage);
  const closingBalances = year.closingBalances;
  const accountWithdrawals: AccountProjectionBreakdown = {
    cash: year.withdrawals.cashWithdrawal,
    gia: year.withdrawals.giaWithdrawal,
    isa: year.withdrawals.isaWithdrawal,
    pension: year.withdrawals.pensionWithdrawal,
  };
  const accountContributions: AccountProjectionBreakdown = {
    cash: year.accountNetContributions.cash + accountWithdrawals.cash,
    gia: year.contributions.giaContribution,
    isa: year.contributions.isaContribution,
    pension: year.contributions.pensionContribution,
  };
  const accountDifferences: AccountProjectionBreakdown = { cash: 0, gia: 0, isa: 0, pension: 0 };
  for (const account of ["cash", "gia", "isa", "pension"] as const) {
    accountDifferences[account] =
      closingBalances[account] - openingBalances[account] -
      year.accountInvestmentIncome[account] -
      accountContributions[account] + accountWithdrawals[account];
  }
  const total = (values: AccountProjectionBreakdown) =>
    values.cash + values.gia + values.isa + values.pension;
  const externalIncome = year.totalIncome - year.pensionDrawdownIncome;
  const externalPensionContribution = year.contributions.employerPensionContribution;
  const mortgagePayments = year.mortgagePayment + year.mortgageGIARepayment;
  const unfundedSpending = year.unfundedShortfall - year.unpaidMortgagePayment;
  const cashflowDifference =
    externalIncome + externalPensionContribution + total(accountWithdrawals) +
    unfundedSpending - year.tax.totalTax - year.spending - mortgagePayments -
    total(accountContributions);
  const openingAssets = total(openingBalances) + openingBalances.otherAssets;
  const closingAssets = total(closingBalances) + closingBalances.otherAssets;
  const assetDifference =
    openingAssets + year.investmentGrowth + externalIncome +
    externalPensionContribution + unfundedSpending - year.tax.totalTax -
    year.spending - mortgagePayments - closingAssets;
  const mortgageDifference =
    openingMortgage + year.mortgageInterest - mortgagePayments -
    closingBalances.mortgage;
  const netWorthDifference = year.netWorth - (
    openingAssets - openingMortgage + year.investmentGrowth + externalIncome +
    externalPensionContribution + unfundedSpending - year.tax.totalTax -
    year.spending - year.mortgageInterest
  );
  const isReconciled =
    Math.abs(cashflowDifference) <= 0.01 &&
    Math.abs(assetDifference) <= 0.01 &&
    Math.abs(mortgageDifference) <= 0.01 &&
    Math.abs(netWorthDifference) <= 0.01 &&
    Object.values(accountDifferences).every((difference) => Math.abs(difference) <= 0.01);
  if (!isReconciled) {
    throw new Error(
      `Annual ledger at age ${year.age} does not reconcile: ${JSON.stringify({ cashflowDifference, assetDifference, mortgageDifference, netWorthDifference, accountDifferences })}`,
    );
  }
  return {
    ...year,
    openingBalances,
    accountContributions,
    accountWithdrawals,
    externalIncome,
    additionalPensionFunding: externalPensionContribution,
    totalAccountContributions: total(accountContributions),
    totalAccountWithdrawals: total(accountWithdrawals),
    unfundedCosts: unfundedSpending,
    totalMortgagePayments: mortgagePayments,
    operatingCashflow: year.netCashflow,
    reconciliation: {
      openingAssets,
      closingAssets,
      openingNetWorth: openingAssets - openingMortgage,
      closingNetWorth: year.netWorth,
      cashflowDifference,
      assetDifference,
      mortgageDifference,
      netWorthDifference,
      accountDifferences,
      isReconciled,
    },
  };
}

// Converts real (inflation-adjusted) yield to nominal yield
// Formula: (1 + real) × (1 + inflation) - 1
function realYieldToNominal(realYield: number, inflationRate: number): number {
  return (1 + realYield) * (1 + inflationRate) - 1;
}

// Applies investment returns to account balances
// Calculates growth for each account type (ISA, Pension, GIA interest/dividends/capital, Cash)
// Separates interest/dividend income from capital growth
// Returns updated balances and income breakdown
function calculateInvestmentGrowth(
  balances: AccountBalances,
  assumptions: Assumptions,
): { balances: AccountBalances; income: InvestmentIncome } {
  const inflation = assumptions.inflationRate;
  const isaGrowth: Record<PersonKey, number> = {
    person1:
      balances.isa.person1 *
      realYieldToNominal(assumptions.isaRealReturn, inflation),
    person2:
      balances.isa.person2 *
      realYieldToNominal(assumptions.isaRealReturn, inflation),
  };
  const pensionGrowth: Record<PersonKey, number> = {
    person1:
      balances.pension.person1 *
      realYieldToNominal(assumptions.pensionRealReturn, inflation),
    person2:
      balances.pension.person2 *
      realYieldToNominal(assumptions.pensionRealReturn, inflation),
  };
  const giaInterest =
    balances.gia *
    realYieldToNominal(assumptions.giaInterestRealYield, inflation);
  const giaDividends =
    balances.gia *
    realYieldToNominal(assumptions.giaDividendRealYield, inflation);
  const giaCapitalGrowth =
    balances.gia *
    realYieldToNominal(assumptions.giaCapitalGrowthRealYield, inflation);
  const cashInterest =
    balances.cash *
    realYieldToNominal(assumptions.cashInterestRealYield, inflation);
  const interestIncome = giaInterest + cashInterest;

  return {
    balances: {
      isa: {
        person1: balances.isa.person1 + isaGrowth.person1,
        person2: balances.isa.person2 + isaGrowth.person2,
      },
      pension: {
        person1: balances.pension.person1 + pensionGrowth.person1,
        person2: balances.pension.person2 + pensionGrowth.person2,
      },
      gia: Math.max(0, balances.gia + giaCapitalGrowth),
      giaCostBasis: balances.giaCostBasis,
      cash: balances.cash,
    },
    income: {
      interest: interestIncome,
      dividends: giaDividends,
      capitalGrowth: giaCapitalGrowth,
      totalGrowth:
        sumPersonValues(isaGrowth) +
        sumPersonValues(pensionGrowth) +
        giaCapitalGrowth,
      byAccount: {
        isa: sumPersonValues(isaGrowth),
        pension: sumPersonValues(pensionGrowth),
        gia: giaCapitalGrowth,
        cash: 0,
      },
      breakdown: {
        isa: sumPersonValues(isaGrowth),
        pension: sumPersonValues(pensionGrowth),
        giaInterest,
        giaDividends,
        giaCapitalGrowth,
        cashInterest,
      },
    },
  };
}

// Processes contributions to investment accounts in priority order
// Respects annual allowances (ISA £20k, Pension £60k per person)
// Calculates tax relief on pension contributions
// Auto-optimizes remaining cashflow if enabled (e.g., prioritize higher-earning spouse for pension)
// Returns updated balances, contribution breakdown, and tax impact
function addContributions(
  balances: AccountBalances,
  plan: RetirementPlan,
  availableCashflow: number,
  mortgageBalance: number,
): {
  balances: AccountBalances;
  contributions: ContributionBreakdown;
  cashNetContribution: number;
  mortgageOverpayment: number;
} {
  const contributions = createZeroContributions();
  const updatedBalances = cloneAccountBalances(balances);
  const currentPensionContributions = () => ({
    person1: contributions.byPerson.person1.pensionContribution,
    person2: contributions.byPerson.person2.pensionContribution,
  });
  const calculateContributionTaxes = () =>
    calculatePersonTaxes(
      plan,
      taxYear,
      annualIncome,
      investmentIncome,
      createZeroWithdrawals(),
      0,
      currentPensionContributions(),
    );
  let remainingCashflow = Math.max(0, availableCashflow);
  let personTaxes = calculateContributionTaxes();
  let tax = combineTaxes(personTaxes);
  if ((!isWorking.person1 && !isWorking.person2) || remainingCashflow <= 0) {
    return {
      balances: updatedBalances,
      contributions,
      tax,
      personTaxes,
      cashNetContribution: remainingCashflow,
    };
  }

  const scheduledByPerson: Record<
    PersonKey,
    { isa: number; pension: number }
  > = {
    person1: {
      isa: isWorking.person1
        ? plan.people.person1.assets.isa.monthlyContribution * MONTHS_PER_YEAR
        : 0,
      pension: isWorking.person1
        ? plan.people.person1.assets.pension.monthlyContribution * MONTHS_PER_YEAR
        : 0,
    },
    person2: {
      isa: isWorking.person2
        ? plan.people.person2.assets.isa.monthlyContribution * MONTHS_PER_YEAR
        : 0,
      pension: isWorking.person2
        ? plan.people.person2.assets.pension.monthlyContribution * MONTHS_PER_YEAR
        : 0,
    },
  };
  const scheduledGiaContribution =
    plan.assets.gia.monthlyContribution * MONTHS_PER_YEAR;
  const people: PersonKey[] =
    plan.personalDetails.householdType === "joint"
      ? ["person1", "person2"]
      : ["person1"];
  const reserveTopUp = Math.min(
    remainingCashflow,
    Math.max(0, plan.taxSettings.minimumCashReserve - updatedBalances.cash),
  );
  remainingCashflow -= reserveTopUp;

  const addContribution = (
    account: Exclude<AccountType, "cash">,
    personKey: PersonKey | null,
    requestedAmount: number,
  ): number => {
    if (requestedAmount <= MONEY_EPSILON || remainingCashflow <= MONEY_EPSILON) {
      return 0;
    }

    let maximumAmount = requestedAmount;
    if (account === "isa" && personKey !== null) {
      maximumAmount = Math.min(
        maximumAmount,
        Math.max(
          0,
          ANNUAL_ISA_ALLOWANCE -
            contributions.byPerson[personKey].isaContribution,
        ),
      );
    } else if (account === "pension" && personKey !== null) {
      const relevantEarnings =
        annualIncome[personKey].salary + annualIncome[personKey].secondSalary;
      const pensionLimit = Math.min(
        ANNUAL_PENSION_ALLOWANCE,
        relevantEarnings > 0
          ? relevantEarnings
          : MINIMUM_PENSION_CONTRIBUTION_FOR_TAX_RELIEF,
      );
      maximumAmount = Math.min(
        maximumAmount,
        Math.max(
          0,
          pensionLimit -
            contributions.byPerson[personKey].pensionContribution,
        ),
      );
    }
    if (maximumAmount <= MONEY_EPSILON) {
      return 0;
    }

    const taxCost = (amount: number): number => {
      if (account !== "pension" || personKey === null) {
        return amount;
      }

      contributions.byPerson[personKey].pensionContribution += amount;
      const taxAfterContribution = combineTaxes(calculateContributionTaxes());
      contributions.byPerson[personKey].pensionContribution -= amount;
      const taxRelief = Math.max(0, tax.totalTax - taxAfterContribution.totalTax);
      return amount - taxRelief;
    };

    let amount = maximumAmount;
    if (taxCost(amount) > remainingCashflow) {
      let low = 0;
      let high = amount;
      for (let iteration = 0; iteration < 48; iteration += 1) {
        const midpoint = (low + high) / 2;
        if (taxCost(midpoint) <= remainingCashflow) {
          low = midpoint;
        } else {
          high = midpoint;
        }
      }
      amount = low;
    }
    if (amount <= MONEY_EPSILON) {
      return 0;
    }

    const previousTax = tax;
    if (account === "isa" && personKey !== null) {
      contributions.byPerson[personKey].isaContribution += amount;
      updatedBalances.isa[personKey] += amount;
      contributions.isaContribution += amount;
    } else if (account === "pension" && personKey !== null) {
      contributions.byPerson[personKey].pensionContribution += amount;
      updatedBalances.pension[personKey] += amount;
      contributions.pensionContribution += amount;
    } else if (account === "gia") {
      contributions.giaContribution += amount;
      updatedBalances.gia += amount;
      updatedBalances.giaCostBasis += amount;
    }
    personTaxes = calculateContributionTaxes();
    tax = combineTaxes(personTaxes);
    remainingCashflow = Math.max(
      0,
      remainingCashflow -
        amount +
        Math.max(0, previousTax.totalTax - tax.totalTax),
    );
    return amount;
  };

  const scheduledAmount = (
    account: "isa" | "pension",
    personKey: PersonKey,
  ) => scheduledByPerson[personKey][account];
  for (const account of plan.taxSettings.accumulationPriority) {
    if (account === "gia") {
      addContribution("gia", null, scheduledGiaContribution);
      continue;
    }
    for (const personKey of people) {
      addContribution(
        account,
        personKey,
        scheduledAmount(account, personKey),
      );
    }
  }

  if (plan.taxSettings.optimiseTaxAutomatically) {
    for (const account of plan.taxSettings.accumulationPriority) {
      if (remainingCashflow <= MONEY_EPSILON || account === "cash") {
        break;
      }
      if (account === "gia") {
        addContribution("gia", null, remainingCashflow);
        continue;
      }
      if (account === "isa") {
        for (const personKey of people) {
          addContribution("isa", personKey, remainingCashflow);
        }
        continue;
      }
      const pensionCandidates = [...people].sort((first, second) => {
        const taxSavingFor = (personKey: PersonKey) => {
          const currentTax = tax.totalTax;
          contributions.byPerson[personKey].pensionContribution += 1;
          const increasedTax = combineTaxes(calculateContributionTaxes()).totalTax;
          contributions.byPerson[personKey].pensionContribution -= 1;
          return currentTax - increasedTax;
        };
        return taxSavingFor(second) - taxSavingFor(first);
      });
      for (const personKey of pensionCandidates) {
        addContribution("pension", personKey, remainingCashflow);
      }
    }
  }

  const excessCashInvested = Math.max(
    0,
    balances.cash - plan.taxSettings.minimumCashReserve - excessCashRemaining,
  );

  return {
    balances: updatedBalances,
    contributions,
    tax,
    personTaxes,
    cashNetContribution: reserveTopUp + remainingCashflow,
  };
}

// Withdraws funds from a specified account to meet spending/obligations
// Respects minimum cash reserve; proportionally withdraws from both people's ISA/Pension
// For GIA, tracks realized capital gains based on cost basis ratio
// Returns amount that couldn't be withdrawn and capital gains realized
function withdrawFromSource(
  source: WithdrawalSource,
  requestedAmount: number,
  balances: AccountBalances,
  withdrawals: WithdrawalBreakdown,
): { remaining: number; realizedCapitalGain: number } {
  if (source === "isa" || source === "pension") {
    const account = balances[source];
    const available = account.person1 + account.person2;
    const amount = Math.min(available, requestedAmount);
    const person1Amount =
      available > MONEY_EPSILON
        ? amount * (account.person1 / available)
        : 0;
    const person2Amount = Math.min(account.person2, amount - person1Amount);
    account.person1 = Math.max(0, account.person1 - person1Amount);
    account.person2 = Math.max(0, account.person2 - person2Amount);
    const personWithdrawalKey =
      source === "isa" ? "isaWithdrawal" : "pensionWithdrawal";
    withdrawals.byPerson.person1[personWithdrawalKey] += person1Amount;
    withdrawals.byPerson.person2[personWithdrawalKey] += person2Amount;
    withdrawals[personWithdrawalKey] += person1Amount + person2Amount;
    return {
      remaining: requestedAmount - person1Amount - person2Amount,
      realizedCapitalGain: 0,
    };
  }

  const available = source === "cash" ? balances.cash : balances.gia;
  const amount = Math.min(available, requestedAmount);
  if (source === "cash") {
    balances.cash = Math.max(0, balances.cash - amount);
    withdrawals.cashWithdrawal += amount;
    return {
      remaining: requestedAmount - amount,
      realizedCapitalGain: 0,
    };
  }

  balances.gia = Math.max(0, balances.gia - amount);
  let realizedCapitalGain = 0;
  if (available > MONEY_EPSILON) {
    const costBasisSold = balances.giaCostBasis * (amount / available);
    realizedCapitalGain = amount - costBasisSold;
    balances.giaCostBasis = Math.max(0, balances.giaCostBasis - costBasisSold);
  }
  withdrawals.giaWithdrawal += amount;
  return {
    remaining: requestedAmount - amount,
    realizedCapitalGain,
  };
}

function taxFreePensionWithdrawal(
  plan: RetirementPlan,
  person: PersonKey,
  withdrawals: WithdrawalBreakdown,
  remainingAllowance: Record<PersonKey, number>,
): number {
  return plan.taxSettings.usePensionTaxFreeCash
    ? Math.min(withdrawals.byPerson[person].pensionWithdrawal * 0.25, remainingAllowance[person])
    : 0;
}

// Builds tax calculation inputs for one person
// Separates taxable investment income (person1 only) from non-taxable
// Tracks pension contributions for relief calculation
function createTaxInputs(
  plan: RetirementPlan,
  taxYear: number,
  personKey: PersonKey,
  annualIncome: Record<PersonKey, AnnualIncome>,
  investmentIncome: InvestmentIncome,
  withdrawals: WithdrawalBreakdown,
  realizedCapitalGains: number,
  remainingTaxFreeAllowance: Record<PersonKey, number>,
  pensionContributions: Record<PersonKey, number>,
): TaxInputs {
  const personIncome = annualIncome[personKey];
  const taxableInvestments = personKey === "person1";
  return {
    taxYear,
    inflationRate: plan.assumptions.inflationRate,
    jurisdiction: plan.taxSettings.jurisdiction,
    age: personIncome.age,
    statePensionAge: plan.people[personKey].income.statePensionAge,
    employmentIncomes: [personIncome.salary, personIncome.secondSalary],
    rentalProfit: personIncome.rental,
    otherTaxableIncome: personIncome.other,
    pensionIncome: withdrawals.byPerson[personKey].pensionWithdrawal -
      taxFreePensionWithdrawal(plan, personKey, withdrawals, remainingTaxFreeAllowance),
    statePensionIncome: personIncome.statePension,
    savingsInterest: taxableInvestments
      ? Math.max(0, investmentIncome.interest)
      : 0,
    dividendIncome: taxableInvestments
      ? Math.max(0, investmentIncome.dividends)
      : 0,
    capitalGains: taxableInvestments ? realizedCapitalGains : 0,
    pensionContributions: pensionContributions[personKey],
  };
}

// Calculates individual tax liabilities for both household members
// In joint household, only person1 pays tax on investment income
// Returns separate tax results for person1 and person2
function calculatePersonTaxes(
  plan: RetirementPlan,
  taxYear: number,
  annualIncome: Record<PersonKey, AnnualIncome>,
  investmentIncome: InvestmentIncome,
  withdrawals: WithdrawalBreakdown,
  realizedCapitalGains: number,
  remainingTaxFreeAllowance: Record<PersonKey, number>,
  pensionContributions: Record<PersonKey, number> = {
    person1: 0,
    person2: 0,
  },
): Record<PersonKey, TaxResult> {
  const person1 = calculateUkTax(
    createTaxInputs(
      plan,
      taxYear,
      "person1",
      annualIncome,
      investmentIncome,
      withdrawals,
      realizedCapitalGains,
      remainingTaxFreeAllowance,
      pensionContributions,
    ),
  );
  const person2 =
    plan.personalDetails.householdType === "joint"
      ? calculateUkTax(
          createTaxInputs(
            plan,
            taxYear,
            "person2",
            annualIncome,
            investmentIncome,
            withdrawals,
            realizedCapitalGains,
            remainingTaxFreeAllowance,
            pensionContributions,
          ),
        )
      : createZeroTaxResult();
  return { person1, person2 };
}

// Combines individual tax results into household totals
function combineTaxes(
  personTaxes: Record<PersonKey, TaxResult>,
): TaxResult {
  return {
    grossIncome:
      personTaxes.person1.grossIncome + personTaxes.person2.grossIncome,
    personalAllowance:
      personTaxes.person1.personalAllowance +
      personTaxes.person2.personalAllowance,
    taxableIncome:
      personTaxes.person1.taxableIncome + personTaxes.person2.taxableIncome,
    incomeTax: personTaxes.person1.incomeTax + personTaxes.person2.incomeTax,
    nationalInsurance:
      personTaxes.person1.nationalInsurance +
      personTaxes.person2.nationalInsurance,
    capitalGainsTax:
      personTaxes.person1.capitalGainsTax +
      personTaxes.person2.capitalGainsTax,
    totalTax: personTaxes.person1.totalTax + personTaxes.person2.totalTax,
  };
}

// Deep clones account balances (needed to avoid mutating shared references)
function cloneAccountBalances(balances: AccountBalances): AccountBalances {
  return {
    ...balances,
    isa: { ...balances.isa },
    pension: { ...balances.pension },
  };
}

function getWithdrawalOrders(priority: AccountType[]): AccountType[][] {
  const orders: AccountType[][] = [];
  const permute = (remaining: AccountType[], current: AccountType[]) => {
    if (remaining.length === 0) {
      permutations.push(current);
      return;
    }
    for (let index = 0; index < remaining.length; index += 1) {
      permute(
        remaining.filter((_, remainingIndex) => remainingIndex !== index),
        [...current, remaining[index]],
      );
    }
  };
  permute(preferred, []);
  return pensionStrategy === "exhaust-first"
    ? permutations.filter((order) =>
        order.indexOf("pension") < order.indexOf("gia") &&
        order.indexOf("pension") < order.indexOf("isa"),
      )
    : permutations;
}

// Tracks result of evaluating one withdrawal scenario
interface WithdrawalEvaluation {
  balances: AccountBalances;
  withdrawals: WithdrawalBreakdown;
  realizedCapitalGains: number;
  personTaxes: Record<PersonKey, TaxResult>;
  tax: TaxResult;
  totalWithdrawn: number;
  netFunds: number;
}

// Tests one specific withdrawal order and calculates resulting taxes
// Simulates withdrawing in sequence from accounts in specified order
// Returns balances, withdrawals breakdown, taxes, and net cash available
function evaluateWithdrawals(
  plan: RetirementPlan,
  taxYear: number,
  annualIncome: Record<PersonKey, AnnualIncome>,
  investmentIncome: InvestmentIncome,
  balancesBeforeWithdrawals: AccountBalances,
  withdrawalOrder: WithdrawalSource[],
  requestedAmount: number,
  initialRealizedCapitalGains: number,
  pensionStrategy: RetirementPlan["taxSettings"]["pensionStrategy"],
  remainingTaxFreeAllowance: Record<PersonKey, number>,
): WithdrawalEvaluation {
  const balances = cloneAccountBalances(balancesBeforeWithdrawals);
  const withdrawals = createZeroWithdrawals();
  let remaining = requestedAmount;
  let realizedCapitalGains = initialRealizedCapitalGains;
  if (pensionStrategy === "proportional") {
    const cashAboveReserve = Math.min(
      remaining,
      Math.max(0, balances.cash - plan.taxSettings.minimumCashReserve),
    );
    withdrawFromSource("cash", cashAboveReserve, balances, withdrawals);
    remaining -= cashAboveReserve;
    const availableByAccount: Record<Exclude<AccountType, "cash">, number> = {
      gia: balances.gia,
      isa: sumPersonValues(balances.isa),
      pension: sumPersonValues(balances.pension),
    };
    const totalAvailable = Object.values(availableByAccount).reduce(
      (total, amount) => total + amount,
      0,
    );
    const proportionalWithdrawal = Math.min(remaining, totalAvailable);
    let remainingToAllocate = proportionalWithdrawal;
    const availableAccounts = (
      Object.keys(availableByAccount) as Array<keyof typeof availableByAccount>
    ).filter((account) => availableByAccount[account] > MONEY_EPSILON);
    for (const [index, account] of availableAccounts.entries()) {
      const amount =
        index === availableAccounts.length - 1
          ? remainingToAllocate
          : Math.min(
              availableByAccount[account],
              (proportionalWithdrawal * availableByAccount[account]) /
                totalAvailable,
            );
      const result = withdrawFromSource(
        account,
        amount,
        balances,
        withdrawals,
      );
      const withdrawn = amount - result.remaining;
      remainingToAllocate -= withdrawn;
      remaining -= withdrawn;
      realizedCapitalGains += result.realizedCapitalGain;
    }
  } else {
    for (const source of withdrawalOrder) {
      if (source === "cash") {
        const amount = Math.min(
          remaining,
          Math.max(0, balances.cash - plan.taxSettings.minimumCashReserve),
        );
        withdrawFromSource("cash", amount, balances, withdrawals);
        remaining -= amount;
        continue;
      }
      if (source === "pension") {
        const threshold = higherRateThreshold(
          taxYear,
          plan.assumptions.inflationRate,
          plan.taxSettings.jurisdiction,
        );
        const headroom: Record<PersonKey, number> = { person1: 0, person2: 0 };
        for (const person of ["person1", "person2"] as const) {
          const income = annualIncome[person];
          const taxableIncome =
            income.salary + income.secondSalary + income.rental + income.other +
            income.statePension +
            (person === "person1"
              ? Math.max(0, investmentIncome.interest) +
                Math.max(0, investmentIncome.dividends)
              : 0);
          const taxableHeadroom = Math.max(0, threshold - taxableIncome);
          const availableTaxFree = plan.taxSettings.usePensionTaxFreeCash
            ? remainingTaxFreeAllowance[person]
            : 0;
          headroom[person] = Math.min(
            balances.pension[person],
            taxableHeadroom + Math.min(availableTaxFree, taxableHeadroom / 3),
          );
        }
        for (let pass = 0; pass < 2 && remaining > MONEY_EPSILON; pass += 1) {
          const eligible = (["person1", "person2"] as const).filter(
            (person) => headroom[person] > MONEY_EPSILON,
          );
          const totalBalance = eligible.reduce(
            (total, person) => total + balances.pension[person],
            0,
          );
          const amountToAllocate = remaining;
          for (const person of eligible) {
            const amount = Math.min(
              remaining,
              headroom[person],
              amountToAllocate * balances.pension[person] / totalBalance,
            );
            balances.pension[person] -= amount;
            headroom[person] -= amount;
            withdrawals.byPerson[person].pensionWithdrawal += amount;
            withdrawals.pensionWithdrawal += amount;
            remaining -= amount;
          }
        }
        continue;
      }
      const result = withdrawFromSource(
        source,
        remaining,
        balances,
        withdrawals,
      );
      remaining = result.remaining;
      realizedCapitalGains += result.realizedCapitalGain;
      if (remaining <= MONEY_EPSILON) {
        break;
      }
    }
  }

  if (remaining > MONEY_EPSILON) {
    const pensionResult = withdrawFromSource("pension", remaining, balances, withdrawals);
    remaining = pensionResult.remaining;
  }
  if (remaining > MONEY_EPSILON) {
    withdrawFromSource("cash", remaining, balances, withdrawals);
  }

  const totalWithdrawn =
    withdrawals.cashWithdrawal +
    withdrawals.giaWithdrawal +
    withdrawals.isaWithdrawal +
    withdrawals.pensionWithdrawal;
  const personTaxes = calculatePersonTaxes(
    plan,
    taxYear,
    annualIncome,
    investmentIncome,
    withdrawals,
    realizedCapitalGains,
    remainingTaxFreeAllowance,
  );
  const tax = combineTaxes(personTaxes);
  const recurringIncome =
    Object.values(annualIncome).reduce(
      (total, income) =>
        total +
        income.salary +
        income.secondSalary +
        income.rental +
        income.other +
        income.statePension,
      0,
    ) +
    investmentIncome.interest +
    investmentIncome.dividends;

  return {
    balances,
    withdrawals,
    realizedCapitalGains,
    personTaxes,
    tax,
    totalWithdrawn,
    netFunds: recurringIncome + totalWithdrawn - tax.totalTax,
  };
}

// Builds income projection row for one person
// Combines employment, investment, pension withdrawal, and capital gains income
function createPersonProjectionIncome(
  income: AnnualIncome,
  interestIncome: number,
  dividendIncome: number,
  pensionDrawdownIncome: number,
  realizedCapitalGains: number,
): AnnualPersonIncome {
  const totalIncome =
    income.salary +
    income.secondSalary +
    income.rental +
    income.other +
    income.statePension +
    interestIncome +
    dividendIncome +
    pensionDrawdownIncome;
  return {
    age: income.age,
    salaryIncome: income.salary,
    secondSalaryIncome: income.secondSalary,
    rentalIncome: income.rental,
    otherIncomeAmount: income.other,
    statePensionIncome: income.statePension,
    interestIncome,
    dividendIncome,
    pensionDrawdownIncome,
    realizedCapitalGains,
    totalIncome,
  };
}

// Core year-by-year projection simulation
// Flow: investment growth → income calculation → taxes → spending/mortgage → contributions or withdrawals
// If surplus cash: fund investment accounts in priority order
// If deficit: withdraw in tax-optimized order if enabled, otherwise use configured priority
// Returns complete annual snapshot with all income, spending, tax, and balance data
function simulateYear(
  plan: RetirementPlan,
  assumptions: Assumptions,
  periodStartAge: number,
  openingBalances: AccountBalances,
  openingMortgageBalance: number,
  remainingTaxFreeAllowance: Record<PersonKey, number>,
): ProjectionYear {
  // Returns apply to opening balances; scheduled contributions are added at year-end.
  // Calculate investment growth on opening balances
  const growthResult = calculateInvestmentGrowth(openingBalances, assumptions);
  const balancesAfterGrowth = growthResult.balances;

  // Calculate income components for this year
  const annualIncome = calculateAnnualIncome(
    plan,
    periodStartAge - plan.people.person1.income.currentAge,
  );

  // Determine UK tax year for this projection year
  const taxYear =
    CURRENT_UK_TAX_YEAR +
    periodStartAge -
    plan.people.person1.income.currentAge;
  const mortgageYear = calculateMortgageYear(
    openingMortgageBalance - mortgageGIARepayment,
    plan,
    periodStartAge,
  );
  const spending = calculateSpending(plan, periodStartAge);
  const recurringIncome =
    sumAnnualIncome(annualIncome, "salary") +
    sumAnnualIncome(annualIncome, "secondSalary") +
    sumAnnualIncome(annualIncome, "rental") +
    sumAnnualIncome(annualIncome, "other") +
    sumAnnualIncome(annualIncome, "statePension") +
    growthResult.income.interest +
    growthResult.income.dividends;

  // Calculate base taxes without any withdrawals (used for net cashflow calculation)
  const zeroWithdrawals = createZeroWithdrawals();
  let personTaxes = calculatePersonTaxes(
    plan,
    taxYear,
    annualIncome,
    growthResult.income,
    zeroWithdrawals,
    mortgageGIAGain,
    remainingTaxFreeAllowance,
  );
  const baseTax = combineTaxes(personTaxes);

  // Calculate net cashflow: income - taxes - essential spending (spending + mortgage)
  const spendingAndMortgage = spending + mortgageYear.payment;
  const netCashflowBeforeWithdrawals =
    recurringIncome - baseTax.totalTax - spendingAndMortgage;

  // Initialize with zero values; will be updated based on surplus/deficit
  let contributionBreakdown = createZeroContributions();
  let withdrawals = zeroWithdrawals;
  let realizedCapitalGains = mortgageGIAGain;
  let tax = baseTax;
  let balances = balancesAfterGrowth;
  let unfundedShortfall = 0;
  let pensionDrawdownIncome = 0;
  let cashNetContribution = 0;
  let mortgageOverpayment = 0;
  let unpaidMortgagePayment = 0;

  if (netCashflowBeforeWithdrawals > 0) {
    const contributionResult = addContributions(
      balancesAfterGrowth,
      plan,
      netCashflowBeforeWithdrawals,
      mortgageYear.balance,
    );
    balances = contributionResult.balances;
    contributionBreakdown = contributionResult.contributions;
    cashNetContribution = contributionResult.cashNetContribution;
    balances.cash += cashNetContribution;
  } else if (netCashflowBeforeWithdrawals < 0) {
    const availableAssets =
      balancesAfterGrowth.cash +
      balancesAfterGrowth.gia +
      sumPersonValues(balancesAfterGrowth.isa) +
      sumPersonValues(balancesAfterGrowth.pension);
    const requiredNetFunds = spendingAndMortgage;
    const withdrawalOrders = getWithdrawalOrders(
      plan.taxSettings.withdrawalPriority,
      plan.taxSettings.pensionStrategy,
    );
    const orders = plan.taxSettings.optimiseTaxAutomatically &&
      plan.taxSettings.pensionStrategy !== "proportional"
      ? withdrawalOrders
      : [withdrawalOrders[0]];
    let bestEvaluation: WithdrawalEvaluation | null = null;
    let bestWithdrawalAmount = Number.POSITIVE_INFINITY;

    for (const order of orders) {
      let high = availableAssets;
      let evaluation = evaluateWithdrawals(
        plan,
        taxYear,
        annualIncome,
        growthResult.income,
        balancesAfterGrowth,
        order,
        high,
        realizedCapitalGains,
        plan.taxSettings.pensionStrategy,
        remainingTaxFreeAllowance,
      );

      if (evaluation.netFunds >= requiredNetFunds) {
        let low = 0;
        for (let iteration = 0; iteration < 48; iteration += 1) {
          const midpoint = (low + high) / 2;
          const midpointEvaluation = evaluateWithdrawals(
            plan,
            taxYear,
            annualIncome,
            growthResult.income,
            balancesAfterGrowth,
            order,
            midpoint,
            realizedCapitalGains,
            plan.taxSettings.pensionStrategy,
            remainingTaxFreeAllowance,
          );
          if (midpointEvaluation.netFunds >= requiredNetFunds) {
            high = midpoint;
            evaluation = midpointEvaluation;
          } else {
            low = midpoint;
          }
        }
        high = Math.round(high * 100) / 100;
        evaluation = evaluateWithdrawals(
          plan,
          taxYear,
          annualIncome,
          growthResult.income,
          balancesAfterGrowth,
          order,
          high,
          realizedCapitalGains,
          plan.taxSettings.pensionStrategy,
          remainingTaxFreeAllowance,
        );
        if (evaluation.netFunds < requiredNetFunds - MONEY_EPSILON) {
          high += 0.01;
          evaluation = evaluateWithdrawals(
            plan,
            taxYear,
            annualIncome,
            growthResult.income,
            balancesAfterGrowth,
            order,
            high,
            realizedCapitalGains,
            plan.taxSettings.pensionStrategy,
            remainingTaxFreeAllowance,
          );
        }
      }

      const candidateMeetsNeed =
        evaluation.netFunds >= requiredNetFunds - MONEY_EPSILON;
      const bestMeetsNeed =
        bestEvaluation !== null &&
        bestEvaluation.netFunds >= requiredNetFunds - MONEY_EPSILON;
      const isBetter =
        bestEvaluation === null ||
        (candidateMeetsNeed && !bestMeetsNeed) ||
        (candidateMeetsNeed &&
          bestMeetsNeed &&
          (high < bestWithdrawalAmount - MONEY_EPSILON ||
            (Math.abs(high - bestWithdrawalAmount) <= MONEY_EPSILON &&
              evaluation.tax.totalTax < bestEvaluation.tax.totalTax))) ||
        (!candidateMeetsNeed &&
          !bestMeetsNeed &&
          (evaluation.netFunds > bestEvaluation.netFunds + MONEY_EPSILON ||
            (Math.abs(evaluation.netFunds - bestEvaluation.netFunds) <=
              MONEY_EPSILON &&
              evaluation.tax.totalTax < bestEvaluation.tax.totalTax)));
      if (isBetter) {
        bestEvaluation = evaluation;
        bestWithdrawalAmount = high;
      }
    }

    if (!bestEvaluation) {
      throw new Error("Withdrawal optimisation did not evaluate any account order.");
    }
    const evaluation = bestEvaluation;
    balances = evaluation.balances;
    withdrawals = evaluation.withdrawals;
    realizedCapitalGains = evaluation.realizedCapitalGains;
    personTaxes = evaluation.personTaxes;
    tax = evaluation.tax;
    pensionDrawdownIncome = sumPersonValues({
      person1: withdrawals.byPerson.person1.pensionWithdrawal,
      person2: withdrawals.byPerson.person2.pensionWithdrawal,
    });
    const excessFunds = Math.max(0, evaluation.netFunds - requiredNetFunds);
    balances.cash += excessFunds;
    cashNetContribution = excessFunds - withdrawals.cashWithdrawal;
    unfundedShortfall = Math.max(
      0,
      requiredNetFunds - evaluation.netFunds,
    );
    unpaidMortgagePayment = Math.min(
      mortgageYear.payment,
      Math.max(0, unfundedShortfall - spending),
    );
    mortgageYear.payment -= unpaidMortgagePayment;
    mortgageYear.balance += unpaidMortgagePayment;
  }

  if (mortgageGIARepayment > 0) {
    withdrawals.giaWithdrawal += mortgageGIARepayment;
  }

  const isaFirst =
    plan.taxSettings.accumulationPriority.indexOf("isa") <
    plan.taxSettings.accumulationPriority.indexOf("gia");
  const isaPeople: PersonKey[] = plan.personalDetails.householdType === "joint"
    ? ["person1", "person2"]
    : ["person1"];
  const remainingIsaAllowance = isaPeople.reduce(
    (total, person) =>
      total + ANNUAL_ISA_ALLOWANCE - contributionBreakdown.byPerson[person].isaContribution,
    0,
  );
  if (isaFirst && remainingIsaAllowance > MONEY_EPSILON && balances.gia > MONEY_EPSILON) {
    const evaluateTransfer = (sale: number) => {
      const candidateBalances = cloneAccountBalances(balances);
      const candidateWithdrawals: WithdrawalBreakdown = {
        ...withdrawals,
        byPerson: {
          person1: { ...withdrawals.byPerson.person1 },
          person2: { ...withdrawals.byPerson.person2 },
        },
      };
      const disposal = withdrawFromSource("gia", sale, candidateBalances, candidateWithdrawals);
      const gains = realizedCapitalGains + disposal.realizedCapitalGain;
      const candidateTaxes = calculatePersonTaxes(
        plan, taxYear, annualIncome, growthResult.income, candidateWithdrawals, gains,
        remainingTaxFreeAllowance,
      );
      const candidateTax = combineTaxes(candidateTaxes);
      return {
        balances: candidateBalances,
        withdrawals: candidateWithdrawals,
        gains,
        personTaxes: candidateTaxes,
        tax: candidateTax,
        netProceeds: sale - (candidateTax.totalTax - tax.totalTax),
      };
    };

    let grossSale = Math.min(remainingIsaAllowance, balances.gia);
    let transfer = evaluateTransfer(grossSale);
    if (
      Math.abs(transfer.netProceeds - remainingIsaAllowance) > MONEY_EPSILON &&
      grossSale < balances.gia
    ) {
      grossSale = balances.gia;
      transfer = evaluateTransfer(grossSale);
    }
    if (transfer.netProceeds > remainingIsaAllowance) {
      let low = 0;
      let high = grossSale;
      for (let iteration = 0; iteration < 48; iteration += 1) {
        const midpoint = (low + high) / 2;
        if (evaluateTransfer(midpoint).netProceeds > remainingIsaAllowance) {
          high = midpoint;
        } else {
          low = midpoint;
        }
      }
      grossSale = low;
      transfer = evaluateTransfer(grossSale);
    }

    balances = transfer.balances;
    withdrawals = transfer.withdrawals;
    realizedCapitalGains = transfer.gains;
    personTaxes = transfer.personTaxes;
    tax = transfer.tax;
    let remainingTransfer = transfer.netProceeds;
    for (const person of isaPeople) {
      const contribution = Math.min(
        remainingTransfer,
        ANNUAL_ISA_ALLOWANCE - contributionBreakdown.byPerson[person].isaContribution,
      );
      balances.isa[person] += contribution;
      contributionBreakdown.byPerson[person].isaContribution += contribution;
      contributionBreakdown.isaContribution += contribution;
      contributionBreakdown.isaContributionFunding.gia += contribution;
      remainingTransfer -= contribution;
    }
  }

  const pensionTaxFreeWithdrawals: Record<PersonKey, number> = {
    person1: taxFreePensionWithdrawal(plan, "person1", withdrawals, remainingTaxFreeAllowance),
    person2: taxFreePensionWithdrawal(plan, "person2", withdrawals, remainingTaxFreeAllowance),
  };
  const closingTaxFreeAllowance: Record<PersonKey, number> = {
    person1: remainingTaxFreeAllowance.person1 - pensionTaxFreeWithdrawals.person1,
    person2: remainingTaxFreeAllowance.person2 - pensionTaxFreeWithdrawals.person2,
  };
  const finalPensionContributions = calculateEmployerPensionContributions(
    plan, annualIncome, growthResult.income, withdrawals, remainingTaxFreeAllowance,
  );
  for (const personKey of ["person1", "person2"] as const) {
    const employerContribution = finalPensionContributions[personKey];
    if (employerContribution <= MONEY_EPSILON) {
      continue;
    }
    balances.pension[personKey] += employerContribution;
    contributionBreakdown.pensionContribution += employerContribution;
    contributionBreakdown.employerPensionContribution += employerContribution;
    contributionBreakdown.byPerson[personKey].employerPensionContribution =
      employerContribution;
  }

  const totalIncome =
    recurringIncome + pensionDrawdownIncome;
  const netCashflow =
    recurringIncome -
    tax.totalTax -
    spending -
    mortgageYear.payment -
    mortgageGIARepayment;

  const accountValues: AccountBalances = {
    isa: balances.isa,
    pension: balances.pension,
    gia: balances.gia,
    giaCostBasis: balances.giaCostBasis,
    cash: balances.cash,
  };
  const snapshot = createSnapshot(
    periodStartAge + 1,
    periodStartAge,
    taxYear,
    accountValues,
    plan.assets.otherAssets.currentValue,
    mortgageYear.balance,
    {
      person1: annualIncome.person1.age + 1,
      person2: annualIncome.person2.age + 1,
    },
    assumptions,
    closingTaxFreeAllowance,
  );

  return finaliseLedger({
    ...snapshot,
    salaryIncome: sumAnnualIncome(annualIncome, "salary"),
    secondSalaryIncome: sumAnnualIncome(annualIncome, "secondSalary"),
    rentalIncome: sumAnnualIncome(annualIncome, "rental"),
    otherIncome: sumAnnualIncome(annualIncome, "other"),
    statePensionIncome: sumAnnualIncome(annualIncome, "statePension"),
    interestIncome: growthResult.income.interest,
    dividendIncome: growthResult.income.dividends,
    pensionDrawdownIncome,
    taxablePensionDrawdown: pensionDrawdownIncome - sumPersonValues(pensionTaxFreeWithdrawals),
    pensionTaxFreeWithdrawals,
    realizedCapitalGains,
    totalIncome,
    tax,
    personIncomes: {
      person1: createPersonProjectionIncome(
        annualIncome.person1,
        growthResult.income.interest,
        growthResult.income.dividends,
        withdrawals.byPerson.person1.pensionWithdrawal,
        realizedCapitalGains,
      ),
      person2: createPersonProjectionIncome(
        annualIncome.person2,
        0,
        0,
        withdrawals.byPerson.person2.pensionWithdrawal,
        0,
      ),
    },
    personTaxes,
    personTaxBands: {
      person1: calculateTaxBandUsage(createTaxInputs(
        plan, taxYear, "person1", annualIncome, growthResult.income,
        withdrawals, realizedCapitalGains, remainingTaxFreeAllowance, { person1: 0, person2: 0 },
      )),
      person2: plan.personalDetails.householdType === "joint"
        ? calculateTaxBandUsage(createTaxInputs(
            plan, taxYear, "person2", annualIncome, growthResult.income,
            withdrawals, realizedCapitalGains, remainingTaxFreeAllowance, { person1: 0, person2: 0 },
          ))
        : [],
    },
    personMarginalTaxRates: {
      person1: calculateMarginalEmploymentTaxRates(createTaxInputs(
        plan, taxYear, "person1", annualIncome, growthResult.income,
        withdrawals, realizedCapitalGains, remainingTaxFreeAllowance, { person1: 0, person2: 0 },
      )),
      person2: plan.personalDetails.householdType === "joint"
        ? calculateMarginalEmploymentTaxRates(createTaxInputs(
            plan, taxYear, "person2", annualIncome, growthResult.income,
            withdrawals, realizedCapitalGains, remainingTaxFreeAllowance, { person1: 0, person2: 0 },
          ))
        : null,
    },
    spending,
    essentialSpending: spendingBreakdown.essential,
    discretionarySpending: spendingBreakdown.discretionary,
    spendingItems: spendingBreakdown.items,
    mortgagePayment: mortgageYear.payment,
    mortgageInterest: mortgageYear.interest,
    mortgageOverpayment,
    mortgageGIARepayment,
    contributions: contributionBreakdown,
    withdrawals,
    unfundedShortfall,
    unpaidMortgagePayment,
    accountNetContributions: {
      isa: contributionBreakdown.isaContribution - withdrawals.isaWithdrawal,
      pension:
        contributionBreakdown.pensionContribution - withdrawals.pensionWithdrawal,
      gia: contributionBreakdown.giaContribution - withdrawals.giaWithdrawal,
      cash: cashNetContribution,
    },
    accountInvestmentIncome: growthResult.income.byAccount,
    investmentGrowthBreakdown: growthResult.income.breakdown,
    investmentGrowth: growthResult.income.totalGrowth,
    netCashflow,
  }, openingBalances, openingMortgageBalance);
}

// Finds the age at which financial independence is achieved (4% rule)
// Financial independence = annual spending + mortgage × 25 can be covered by non-employment income
// This assumes the 4% safe withdrawal rate from invested assets
function calculateFinancialIndependenceAge(
  plan: RetirementPlan,
  yearlyResults: ProjectionYear[],
): number | null {
  for (const year of yearlyResults) {
    const age = year.age;
    const spending = calculateSpending(plan, age);
    const mortgagePayment = calculateMortgageYear(
      year.mortgageBalance,
      plan,
      age,
    ).payment;
    const projectionYear = year;
    const nonEmploymentIncomeByPerson: Record<PersonKey, AnnualIncome> = {
      person1: {
        age: year.personIncomes.person1.age,
        rental: year.personIncomes.person1.rentalIncome,
        other: year.personIncomes.person1.otherIncomeAmount,
        statePension: year.personIncomes.person1.statePensionIncome,
        salary: 0,
        secondSalary: 0,
      },
      person2: {
        age: year.personIncomes.person2.age,
        rental: year.personIncomes.person2.rentalIncome,
        other: year.personIncomes.person2.otherIncomeAmount,
        statePension: year.personIncomes.person2.statePensionIncome,
        salary: 0,
        secondSalary: 0,
      },
    };
    const zeroWithdrawals = createZeroWithdrawals();
    const nonEmploymentTaxes = combineTaxes(
      calculatePersonTaxes(
        plan,
        projectionYear.taxYear,
        nonEmploymentIncomeByPerson,
        {
          interest: projectionYear.interestIncome,
          dividends: projectionYear.dividendIncome,
          capitalGrowth: 0,
          totalGrowth: 0,
          byAccount: { isa: 0, pension: 0, gia: 0, cash: 0 },
          breakdown: {
            isa: 0,
            pension: 0,
            giaInterest: 0,
            giaDividends: 0,
            giaCapitalGrowth: 0,
            cashInterest: 0,
          },
        },
        zeroWithdrawals,
        0,
        year.remainingPensionTaxFreeAllowance,
      ),
    );
    const nonEmploymentIncome =
      sumAnnualIncome(nonEmploymentIncomeByPerson, "rental") +
      sumAnnualIncome(nonEmploymentIncomeByPerson, "other") +
      sumAnnualIncome(nonEmploymentIncomeByPerson, "statePension") +
      projectionYear.interestIncome +
      projectionYear.dividendIncome -
      nonEmploymentTaxes.totalTax;
    const annualSpendingGap = Math.max(
      0,
      spending + mortgagePayment - nonEmploymentIncome,
    );
    const investableAssets =
      year.totalInvestedAssets + year.cashValue;

    if (
      investableAssets >=
      annualSpendingGap * FINANCIAL_INDEPENDENCE_MULTIPLE
    ) {
      return age;
    }
  }

  return null;
}

// Builds retirement summary from full projection results
// Determines retirement health status: green (healthy), amber (small estate), red (assets run out)
// Calculates milestone ages and total retirement spending
function calculateSummary(
  plan: RetirementPlan,
  yearlyResults: ProjectionYear[],
): RetirementSummary {
  const retirementYear = yearlyResults.find(
    (year) => year.age === plan.personalDetails.retirementAge,
  );
  const finalYear = yearlyResults[yearlyResults.length - 1];
  if (!retirementYear || !finalYear) {
    throw new Error("Projection did not include required summary ages.");
  }

  const ageAssetsRunOut =
    yearlyResults.find((year) => year.unfundedShortfall > MONEY_EPSILON)?.age ??
    null;
  const totalRetirementSpending = yearlyResults.reduce((total, year) => {
    return year.periodStartAge >= plan.personalDetails.retirementAge
      ? total + year.spending
      : total;
  }, 0);

  let status: RetirementSummary["status"];
  if (ageAssetsRunOut !== null) {
    status = "red";
  } else if (finalYear.netWorth < SMALL_ESTATE_THRESHOLD) {
    status = "amber";
  } else {
    status = "green";
  }

  return {
    currentNetWorth: calculateCurrentNetWorth(plan),
    retirementNetWorth: retirementYear.netWorth,
    finalEstateValue: finalYear.netWorth,
    ageAssetsRunOut,
    financialIndependenceAge: calculateFinancialIndependenceAge(
      plan,
      yearlyResults,
    ),
    totalRetirementSpending,
    status,
  };
}

/**
 * Returns an after-tax projection with balances recorded at each age.
 * The opening row matches current inputs; later rows close the prior age-year.
 *
 * Main projection engine: simulates year-by-year from current age to life expectancy
 * - Applies scenario adjustments to investment assumptions (conservative/expected/optimistic)
 * - For each year: applies investment growth → calculates income → determines cash flow →
 *   contributes to or withdraws from accounts based on surplus/deficit
 * - Tracks all income sources, taxes, spending, mortgage, and account balances
 * - Calculates retirement health milestones (financial independence age, assets run out age)
 */
export function calculateProjection(
  plan: RetirementPlan,
  scenario: ScenarioType = plan.scenario,
): ProjectionResult {
  validateRetirementPlan(plan);
  // Apply scenario adjustments (e.g., -2% for conservative scenario)
  const effectiveAssumptions = applyScenario(plan.assumptions, scenario);

  // Initialize account balances from current plan inputs
  const balances: AccountBalances = {
    isa: {
      person1: plan.people.person1.assets.isa.currentValue,
      person2:
        plan.personalDetails.householdType === "joint"
          ? plan.people.person2.assets.isa.currentValue
          : 0,
    },
    pension: {
      person1: plan.people.person1.assets.pension.currentValue,
      person2:
        plan.personalDetails.householdType === "joint"
          ? plan.people.person2.assets.pension.currentValue
          : 0,
    },
    gia: plan.assets.gia.currentValue,
    giaCostBasis: plan.assets.gia.costBasis,
    cash: plan.assets.cash.currentValue,
  };
  const yearlyResults: ProjectionYear[] = [
    createSnapshot(
      plan.people.person1.income.currentAge,
      plan.people.person1.income.currentAge,
      CURRENT_UK_TAX_YEAR,
      balances,
      plan.assets.otherAssets.currentValue,
      plan.assets.mortgage.outstandingBalance,
      {
        person1: plan.people.person1.income.currentAge,
        person2: plan.people.person2.income.currentAge,
      },
      effectiveAssumptions,
      initialTaxFreeAllowance,
    ),
  ];

  // Simulate each year from current age to life expectancy
  let currentBalances = balances;
  let currentMortgageBalance = plan.assets.mortgage.outstandingBalance;
  let currentTaxFreeAllowance = initialTaxFreeAllowance;

  for (
    let age = plan.people.person1.income.currentAge;
    age < plan.personalDetails.lifeExpectancy;
    age += 1
  ) {
    const year = simulateYear(
      plan,
      effectiveAssumptions,
      age,
      currentBalances,
      currentMortgageBalance,
      currentTaxFreeAllowance,
    );
    yearlyResults.push(year);
    // Update balances for next year
    currentBalances = {
      isa: year.personIsaValues,
      pension: year.personPensionValues,
      gia: year.giaValue,
      giaCostBasis: year.giaCostBasis,
      cash: year.cashValue,
    };
    currentMortgageBalance = year.mortgageBalance;
    currentTaxFreeAllowance = year.remainingPensionTaxFreeAllowance;
  }

  return {
    scenario,
    effectiveAssumptions,
    yearlyResults,
    summary: calculateSummary(plan, yearlyResults),
  };
}
