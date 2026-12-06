import assert from "node:assert/strict";
import test from "node:test";
import { createSampleRetirementPlan } from "../../data/sample-plan";
import { calculateProjection } from "./retirement-engine";
import { buildAnnualWaterfalls } from "../charts/buildAnnualWaterfalls";
import { buildAnnualStatement } from "../financial-statements/buildAnnualStatement";

test("projection includes an opening snapshot and all ages through life expectancy", () => {
  const plan = createSampleRetirementPlan();
  const projection = calculateProjection(plan);

  assert.equal(
    projection.yearlyResults.length,
    plan.personalDetails.lifeExpectancy -
      plan.people.person1.income.currentAge +
      1,
  );
  assert.equal(
    projection.yearlyResults[0].age,
    plan.people.person1.income.currentAge,
  );
  assert.equal(
    projection.yearlyResults[0].netWorth,
    projection.summary.currentNetWorth,
  );
  assert.equal(
    projection.yearlyResults[projection.yearlyResults.length - 1].age,
    plan.personalDetails.lifeExpectancy,
  );
});

test("annual waterfalls reconcile wealth and surplus or deficit across the projection", () => {
  const plans = [createSampleRetirementPlan(), createSampleRetirementPlan()];
  plans[1].mortgageConfiguration.annualMortgageOverpaymentTarget = 2_000;
  plans[1].mortgageConfiguration.endOfTermTreatment = "repay-from-gia";

  for (const plan of plans) {
    const projection = calculateProjection(plan);

    for (const [index, year] of projection.yearlyResults.entries()) {
      const openingYear = projection.yearlyResults[Math.max(0, index - 1)];
      assert.ok(openingYear);
      assert.equal(year.reconciliation.isReconciled, true);
      for (const account of ["cash", "gia", "isa", "pension"] as const) {
        assert.equal(year.openingBalances[account], openingYear.closingBalances[account]);
        assert.ok(
          Math.abs(
            year.openingBalances[account] +
              year.accountInvestmentIncome[account] +
              year.accountContributions[account] -
              year.accountWithdrawals[account] -
              year.closingBalances[account],
          ) < 0.01,
          `${account} did not reconcile at age ${year.age}`,
        );
      }
      const sumAccounts = (amounts: typeof year.accountWithdrawals) =>
        amounts.cash + amounts.gia + amounts.isa + amounts.pension;
      assert.ok(Math.abs(
        year.externalIncome + year.contributions.employerPensionContribution +
          sumAccounts(year.accountWithdrawals) + year.unfundedShortfall -
          year.unpaidMortgagePayment -
          year.tax.totalTax - year.spending - year.totalMortgagePayments -
          sumAccounts(year.accountContributions),
      ) < 0.01);
      assert.ok(Math.abs(
        year.reconciliation.openingAssets + year.investmentGrowth +
          year.externalIncome + year.contributions.employerPensionContribution +
          year.unfundedShortfall - year.unpaidMortgagePayment - year.tax.totalTax - year.spending -
          year.totalMortgagePayments - year.reconciliation.closingAssets,
      ) < 0.01);
      const waterfall = buildAnnualWaterfalls(
        year,
        plan,
        projection.effectiveAssumptions,
      );
      const finalWealthStep =
        waterfall.wealthSteps[waterfall.wealthSteps.length - 1];

      assert.equal(waterfall.wealthSteps[0].start, 0);
      assert.equal(finalWealthStep.id, "wealth-net-change");
      assert.equal(
        finalWealthStep.amount,
        waterfall.closingAssets - waterfall.openingAssets,
      );
      assert.ok(
        Math.abs(waterfall.wealthReconciliationDifference) <= 0.01,
        `wealth waterfall did not reconcile at age ${year.age}: ${waterfall.wealthReconciliationDifference}`,
      );
      assert.ok(
        Math.abs(waterfall.flowReconciliationDifference) <= 0.01,
        `cashflow waterfall did not reconcile at age ${year.age}: ${waterfall.flowReconciliationDifference}`,
      );
    }
  }
});

function ledgerTestPlan() {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails, retirementAge: 41, lifeExpectancy: 42, householdType: "single" };
  plan.people.person1.income.currentAge = 40;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment = { currentSalary: 0, annualSalaryGrowthRate: 0 };
  plan.people.person1.income.secondEmployment.currentSalary = 0;
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension.annualAmount = 0;
  plan.people.person1.assets.isa.currentValue = 0;
  plan.people.person1.assets.pension.currentValue = 0;
  plan.people.person1.assets.pension.employerContributionPercent = 0;
  plan.assets.gia.currentValue = 0;
  plan.assets.gia.costBasis = 0;
  plan.assets.cash.currentValue = 0;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0, interestRate: 0, monthlyPayment: 0, mortgageEndAge: 42,
  };
  plan.spending.buckets = [];
  plan.taxSettings.minimumCashReserve = 0;
  plan.taxSettings.optimiseTaxAutomatically = false;
  plan.taxSettings.withdrawalPriority = ["cash", "gia", "pension", "isa"];
  plan.assumptions = {
    isaRealReturn: 0, pensionRealReturn: 0, giaInterestRealYield: 0,
    giaDividendRealYield: 0, giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0, inflationRate: 0,
  };
  return plan;
}

test("withdrawals use pension basic-rate headroom before ISA, then pension and cash reserve", () => {
  const plan = ledgerTestPlan();
  plan.people.person1.income.employment.currentSalary = 40_000;
  plan.people.person1.assets.pension.currentValue = 100_000;
  plan.people.person1.assets.isa.currentValue = 100_000;
  plan.spending.buckets = [{
    id: "spending", name: "Spending", classification: "essential",
    annualAmount: 75_000, inflationRate: 0, startAge: 40, endAge: 40,
  }];
  const year = calculateProjection(plan).yearlyResults[1];
  assert.ok(Math.abs(year.withdrawals.pensionWithdrawal - 10_270 / 0.75) < 0.01);
  assert.ok(Math.abs(year.taxablePensionDrawdown - 10_270) < 0.01);
  assert.ok(year.withdrawals.isaWithdrawal > 0);
  assert.equal(year.reconciliation.isReconciled, true);

  plan.people.person1.income.employment.currentSalary = 0;
  plan.people.person1.assets.isa.currentValue = 0;
  plan.assets.cash.currentValue = 10_000;
  plan.taxSettings.minimumCashReserve = 10_000;
  plan.spending.buckets[0].annualAmount = 200_000;
  const exhausted = calculateProjection(plan).yearlyResults[1];
  assert.equal(exhausted.withdrawals.pensionWithdrawal, 100_000);
  assert.equal(exhausted.withdrawals.cashWithdrawal, 10_000);
  assert.ok(exhausted.unfundedShortfall > 0);
  assert.equal(exhausted.reconciliation.isReconciled, true);
});

test("pension drawdown uses higher and additional rates while preserving ledger reconciliation", () => {
  const plan = ledgerTestPlan();
  plan.people.person1.assets.pension.currentValue = 400_000;
  plan.spending.buckets = [{
    id: "spending", name: "Spending", classification: "essential",
    annualAmount: 150_000, inflationRate: 0, startAge: 40, endAge: 40,
  }];
  const projection = calculateProjection(plan);
  const year = projection.yearlyResults[1];
  const taxable = year.taxablePensionDrawdown;
  assert.ok(taxable > 125_140);
  const expectedTax = 37_700 * 0.2 + (125_140 - 37_700) * 0.4 +
    (taxable - 125_140) * 0.45;
  assert.ok(Math.abs(year.tax.incomeTax - expectedTax) < 0.01);
  assert.equal(year.tax.nationalInsurance, 0);
  assert.ok(Math.abs(year.pensionTaxFreeWithdrawals.person1 - year.pensionDrawdownIncome / 4) < 0.01);
  assert.equal(year.unfundedShortfall, 0);
  assert.equal(year.reconciliation.isReconciled, true);

  const statement = buildAnnualStatement(projection, plan, year.age);
  assert.equal(statement.pensionAnalysis.taxableWithdrawals, taxable);
  assert.equal(statement.pensionAnalysis.taxFreeWithdrawals, year.pensionTaxFreeWithdrawals.person1);
  assert.equal(statement.profitLoss.income.pensionDrawdown, taxable);
  assert.equal(statement.profitLoss.taxFreeWithdrawals.pension, year.pensionTaxFreeWithdrawals.person1);
  assert.ok(Math.abs(statement.cashflowWaterfall.closingDifference) < 0.01);
});

test("pension tax-free allowance accounts for previous cash and is exhausted across years", () => {
  const plan = ledgerTestPlan();
  plan.people.person1.assets.pension.currentValue = 30_000;
  plan.taxSettings.pensionTaxFreeCashAlreadyTaken.person1 = 267_275;
  plan.taxSettings.optimiseTaxAutomatically = true;
  plan.spending.buckets = [{
    id: "spending", name: "Spending", classification: "essential",
    annualAmount: 10_000, inflationRate: 0, startAge: 40, endAge: 41,
  }];
  const years = calculateProjection(plan).yearlyResults;
  assert.equal(years[0].remainingPensionTaxFreeAllowance.person1, 1_000);
  assert.equal(years[1].pensionTaxFreeWithdrawals.person1, 1_000);
  assert.equal(years[1].remainingPensionTaxFreeAllowance.person1, 0);
  assert.equal(years[2].pensionTaxFreeWithdrawals.person1, 0);
  assert.equal(years[2].taxablePensionDrawdown, years[2].pensionDrawdownIncome);
  assert.equal(years[2].reconciliation.isReconciled, true);
});

test("joint pension tax-free allowances are tracked separately", () => {
  const plan = ledgerTestPlan();
  plan.personalDetails.householdType = "joint";
  plan.people.person1.assets.pension.currentValue = 20_000;
  plan.people.person2.assets.pension.currentValue = 20_000;
  plan.people.person2.income.employment.currentSalary = 0;
  plan.people.person2.income.secondEmployment.currentSalary = 0;
  plan.people.person2.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person2.income.statePension.annualAmount = 0;
  plan.people.person2.assets.pension.employerContributionPercent = 0;
  plan.taxSettings.pensionTaxFreeCashAlreadyTaken = { person1: 267_275, person2: 266_275 };
  plan.spending.buckets = [{
    id: "spending", name: "Spending", classification: "essential",
    annualAmount: 20_000, inflationRate: 0, startAge: 40, endAge: 40,
  }];
  const year = calculateProjection(plan).yearlyResults[1];
  assert.equal(year.pensionTaxFreeWithdrawals.person1, 1_000);
  assert.equal(year.pensionTaxFreeWithdrawals.person2, 2_000);
  assert.equal(year.remainingPensionTaxFreeAllowance.person1, 0);
  assert.equal(year.remainingPensionTaxFreeAllowance.person2, 0);
  assert.equal(year.reconciliation.isReconciled, true);
});

test("pension percentage contributions respect the standard and tapered annual allowances", () => {
  const plan = ledgerTestPlan();
  plan.people.person1.assets.pension.employerContributionPercent = 1;
  for (const [salary, expected] of [
    [190_000, 60_000],
    [250_000, 130_000 / 3],
    [350_000, 10_000],
  ] as const) {
    plan.people.person1.income.employment.currentSalary = salary;
    const year = calculateProjection(plan).yearlyResults[1];
    assert.ok(
      Math.abs(year.contributions.pensionContribution - expected) < 0.01,
      `Unexpected pension contribution for salary ${salary}`,
    );
    assert.equal(year.reconciliation.isReconciled, true);
  }
});

test("joint surplus uses each ISA allowance before the GIA", () => {
  const plan = ledgerTestPlan();
  plan.personalDetails.householdType = "joint";
  plan.people.person1.income.employment.currentSalary = 150_000;
  plan.people.person2.income.currentAge = 40;
  plan.people.person2.income.employment.currentSalary = 0;
  plan.people.person2.income.secondEmployment.currentSalary = 0;
  plan.people.person2.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person2.income.statePension.annualAmount = 0;
  plan.people.person2.assets.pension.employerContributionPercent = 0;

  const year = calculateProjection(plan).yearlyResults[1];
  assert.equal(year.contributions.byPerson.person1.isaContribution, 20_000);
  assert.equal(year.contributions.byPerson.person2.isaContribution, 20_000);
  assert.ok(year.contributions.giaContribution > 0);
  assert.equal(year.reconciliation.isReconciled, true);
});

test("ISA-first transfers remaining GIA after funding a deficit, up to the allowance", () => {
  const plan = ledgerTestPlan();
  plan.assets.gia.currentValue = 50_000;
  plan.assets.gia.costBasis = 50_000;
  plan.spending.buckets = [{
    id: "spending", name: "Spending", classification: "essential",
    annualAmount: 5_000, inflationRate: 0, startAge: 40, endAge: 40,
  }];
  const year = calculateProjection(plan).yearlyResults[1];
  assert.ok(Math.abs(year.withdrawals.giaWithdrawal - 25_000) < 0.01);
  assert.ok(Math.abs(year.contributions.isaContribution - 20_000) < 0.01);
  assert.ok(Math.abs(year.contributions.isaContributionFunding.gia - 20_000) < 0.01);
  assert.ok(Math.abs(year.giaValue - 25_000) < 0.01);
  assert.equal(year.unfundedShortfall, 0);
  assert.equal(year.reconciliation.isReconciled, true);
  const waterfall = buildAnnualWaterfalls(year, plan, plan.assumptions);
  assert.ok(Math.abs(waterfall.flowReconciliationDifference) < 0.01);
  assert.ok(Math.abs(waterfall.wealthReconciliationDifference) < 0.01);

  plan.taxSettings.accumulationPriority = ["gia", "isa", "pension", "cash"];
  const giaFirst = calculateProjection(plan).yearlyResults[1];
  assert.equal(giaFirst.withdrawals.giaWithdrawal, 5_000);
  assert.equal(giaFirst.contributions.isaContribution, 0);
});

test("GIA sales fund transfer-related capital gains tax without exceeding the ISA allowance", () => {
  const plan = ledgerTestPlan();
  plan.assets.gia.currentValue = 100_000;
  plan.assets.gia.costBasis = 0;
  const year = calculateProjection(plan).yearlyResults[1];
  assert.ok(Math.abs(year.contributions.isaContribution - 20_000) < 0.01);
  assert.ok(year.tax.capitalGainsTax > 0);
  assert.ok(Math.abs(
    year.withdrawals.giaWithdrawal - year.contributions.isaContribution -
      year.tax.capitalGainsTax,
  ) < 0.01);
  assert.ok(Math.abs(year.giaCostBasis) < 0.01);
  assert.ok(Math.abs(year.realizedCapitalGains - year.withdrawals.giaWithdrawal) < 0.01);
  assert.equal(year.reconciliation.isReconciled, true);

  plan.assets.gia.currentValue = 10_000;
  const limited = calculateProjection(plan).yearlyResults[1];
  assert.equal(limited.withdrawals.giaWithdrawal, 10_000);
  assert.ok(limited.contributions.isaContribution < 10_000);
  assert.ok(Math.abs(
    limited.contributions.isaContribution + limited.tax.capitalGainsTax - 10_000,
  ) < 0.01);
  assert.equal(limited.giaValue, 0);
});

test("transfer tax accounts for gains already realised when funding spending", () => {
  const plan = ledgerTestPlan();
  plan.assets.gia.currentValue = 100_000;
  plan.assets.gia.costBasis = 50_000;
  plan.spending.buckets = [{
    id: "spending", name: "Spending", classification: "essential",
    annualAmount: 5_000, inflationRate: 0, startAge: 40, endAge: 40,
  }];
  const year = calculateProjection(plan).yearlyResults[1];
  assert.ok(Math.abs(year.contributions.isaContribution - 20_000) < 0.01);
  assert.ok(year.tax.capitalGainsTax > 0);
  assert.ok(Math.abs(
    year.withdrawals.giaWithdrawal - year.spending - year.tax.totalTax -
      year.contributions.isaContribution,
  ) < 0.01);
  assert.ok(Math.abs(year.realizedCapitalGains - year.withdrawals.giaWithdrawal / 2) < 0.01);
  assert.ok(Math.abs(year.giaCostBasis - year.giaValue / 2) < 0.01);
  assert.equal(year.reconciliation.isReconciled, true);
});

test("GIA transfers use only the remaining ISA allowance for each person", () => {
  const plan = ledgerTestPlan();
  plan.personalDetails.householdType = "joint";
  plan.people.person1.income.employment.currentSalary = 10_000;
  plan.people.person2.income.employment.currentSalary = 0;
  plan.people.person2.income.secondEmployment.currentSalary = 0;
  plan.people.person2.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person2.income.statePension.annualAmount = 0;
  plan.people.person2.assets.pension.employerContributionPercent = 0;
  plan.assets.gia.currentValue = 50_000;
  plan.assets.gia.costBasis = 50_000;
  const year = calculateProjection(plan).yearlyResults[1];
  assert.ok(Math.abs(year.contributions.isaContributionFunding.cash - 10_000) < 0.01);
  assert.ok(Math.abs(year.contributions.isaContributionFunding.gia - 30_000) < 0.01);
  assert.ok(Math.abs(year.contributions.byPerson.person1.isaContribution - 20_000) < 0.01);
  assert.ok(Math.abs(year.contributions.byPerson.person2.isaContribution - 20_000) < 0.01);
  assert.ok(Math.abs(year.giaValue - 20_000) < 0.01);
  assert.equal(year.reconciliation.isReconciled, true);
  const followingYear = calculateProjection(plan).yearlyResults[2];
  assert.ok(Math.abs(followingYear.contributions.isaContributionFunding.gia - 20_000) < 0.01);
  assert.ok(Math.abs(followingYear.giaValue) < 0.01);
});

test("unfunded mortgage payments remain liabilities rather than reducing debt", () => {
  const plan = ledgerTestPlan();
  plan.assets.mortgage = {
    outstandingBalance: 10_000, interestRate: 0, monthlyPayment: 100, mortgageEndAge: 42,
  };
  const year = calculateProjection(plan).yearlyResults[1];
  assert.equal(year.unfundedShortfall, 1_200);
  assert.equal(year.unpaidMortgagePayment, 1_200);
  assert.equal(year.mortgagePayment, 0);
  assert.equal(year.mortgageBalance, 10_000);
  assert.equal(year.netWorth, -10_000);
  assert.equal(year.reconciliation.isReconciled, true);
  const waterfall = buildAnnualWaterfalls(
    year, plan, plan.assumptions,
  );
  assert.ok(Math.abs(waterfall.flowReconciliationDifference) < 0.01);
  assert.ok(Math.abs(waterfall.wealthReconciliationDifference) < 0.01);
});

test("retirement-age scenarios move linked second-employment start dates", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 65,
    lifeExpectancy: 67,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 64;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.secondEmployment = {
    currentSalary: 10_000,
    annualSalaryGrowthRate: 0,
    startAge: 64,
    startAtRetirementAge: true,
    endAge: 67,
  };
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension = { annualAmount: 0 };
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 0, costBasis: 0, monthlyContribution: 0 };
  plan.assets.cash.currentValue = 0;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 67,
  };
  plan.spending.buckets = [];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const original = calculateProjection(plan);
  assert.equal(original.yearlyResults[2].secondSalaryIncome, 10_000);

  plan.personalDetails.retirementAge = 66;
  const laterRetirement = calculateProjection(plan);
  assert.equal(laterRetirement.yearlyResults[2].secondSalaryIncome, 0);
  assert.equal(laterRetirement.yearlyResults[3].secondSalaryIncome, 10_000);
});

test("partner retirement follows the configured delay on the primary planner's timeline", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = {
    ...plan.personalDetails,
    householdType: "joint",
    retirementAge: 55,
    lifeExpectancy: 60,
  };
  plan.people.person1.income.currentAge = 45;
  plan.people.person2.income.currentAge = 42;
  plan.people.person1.income.employment = {
    currentSalary: 50_000, annualSalaryGrowthRate: 0,
  };
  plan.people.person2.income.employment = {
    currentSalary: 30_000, annualSalaryGrowthRate: 0,
  };
  plan.people.person2.income.secondEmployment = {
    currentSalary: 10_000, annualSalaryGrowthRate: 0,
    startAge: 42, startAtRetirementAge: true, endAge: 100,
  };

  const yearStarting = (projection: ReturnType<typeof calculateProjection>, age: number) => {
    const year = projection.yearlyResults.find((result) => result.periodStartAge === age && result.age !== age);
    assert.ok(year);
    return year;
  };

  const together = calculateProjection(plan);
  const before = yearStarting(together, 54);
  assert.equal(before.age, 55);
  assert.equal(before.personIncomes.person2.salaryIncome, 30_000);
  const retirement = yearStarting(together, 55);
  assert.equal(retirement.personIncomes.person1.salaryIncome, 0);
  assert.equal(retirement.personIncomes.person2.salaryIncome, 0);
  assert.equal(retirement.personIncomes.person2.secondSalaryIncome, 10_000);
  assert.equal(retirement.personTaxes.person2.grossIncome, 10_000);
  assert.equal(retirement.reconciliation.isReconciled, true);

  plan.people.person2.income.currentAge = 50;
  const olderPartner = calculateProjection(plan);
  assert.equal(yearStarting(olderPartner, 54).personIncomes.person2.salaryIncome, 30_000);
  assert.equal(yearStarting(olderPartner, 55).personIncomes.person2.salaryIncome, 0);
  plan.people.person2.income.currentAge = 42;

  plan.personalDetails.partnerRetirementDelayYears = 2;
  const delayed = calculateProjection(plan);
  assert.equal(yearStarting(delayed, 55).personIncomes.person2.salaryIncome, 30_000);
  assert.equal(yearStarting(delayed, 56).personIncomes.person2.secondSalaryIncome, 0);
  assert.equal(yearStarting(delayed, 57).personIncomes.person2.salaryIncome, 0);
  assert.equal(yearStarting(delayed, 57).personIncomes.person2.secondSalaryIncome, 10_000);

  plan.personalDetails.retirementAge = 56;
  const later = calculateProjection(plan);
  assert.equal(yearStarting(later, 57).personIncomes.person2.salaryIncome, 30_000);
  assert.equal(yearStarting(later, 58).personIncomes.person2.salaryIncome, 0);

  plan.people.person2.income.secondEmployment.startAtRetirementAge = false;
  plan.people.person2.income.secondEmployment.startAge = 51;
  const fixedStart = calculateProjection(plan);
  assert.equal(yearStarting(fixedStart, 54).personIncomes.person2.secondSalaryIncome, 10_000);
});

test("partner retirement delay must be a non-negative whole number", () => {
  const plan = createSampleRetirementPlan();
  for (const delay of [-1, 0.5, 121]) {
    plan.personalDetails.partnerRetirementDelayYears = delay;
    assert.throws(() => calculateProjection(plan), /Partner retirement delay/);
  }
});

test("post-retirement adjustment affects discretionary but not essential spending", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 68,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.secondEmployment.currentSalary = 0;
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension = { annualAmount: 0 };
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 0, costBasis: 0, monthlyContribution: 0 };
  plan.assets.cash.currentValue = 0;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 68,
  };
  plan.spending.buckets = [
    {
      id: "essential",
      name: "Essential spending",
      classification: "essential",
      annualAmount: 10_000,
      inflationRate: 0,
      startAge: 65,
      endAge: 67,
    },
    {
      id: "travel",
      name: "Travel",
      classification: "discretionary",
      annualAmount: 20_000,
      inflationRate: 0,
      startAge: 65,
      endAge: 67,
    },
  ];
  plan.spending.discretionarySpendingAdjustmentPercent = 75;
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const projection = calculateProjection(plan);

  assert.equal(projection.yearlyResults[1].spending, 30_000);
  assert.equal(projection.yearlyResults[2].spending, 25_000);

  plan.spending.discretionarySpendingAdjustmentPercent = 130;
  const increasedProjection = calculateProjection(plan);
  assert.equal(increasedProjection.yearlyResults[2].spending, 36_000);
});

test("employment income ends at retirement age while post-retirement income continues", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 65,
    lifeExpectancy: 67,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 64;
  plan.people.person1.income.employment = {
    currentSalary: 50_000,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.secondEmployment = {
    currentSalary: 10_000,
    annualSalaryGrowthRate: 0,
    startAge: 65,
    startAtRetirementAge: false,
    endAge: 67,
  };
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 0, costBasis: 0, monthlyContribution: 0 };
  plan.assets.cash.currentValue = 0;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 67,
  };
  plan.spending.buckets = [];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const projection = calculateProjection(plan);

  assert.equal(projection.yearlyResults[1].salaryIncome, 50_000);
  assert.equal(projection.yearlyResults[2].salaryIncome, 0);
  assert.equal(projection.yearlyResults[2].secondSalaryIncome, 10_000);
});

test("projection reports account-level contributions and investment income", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 67,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment = {
    currentSalary: 30_000,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.secondEmployment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
    startAge: 65,
    startAtRetirementAge: false,
    endAge: 66,
  };
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension = { annualAmount: 0 };
  plan.people.person1.assets.isa = {
    currentValue: 1_000,
    monthlyContribution: 10,
  };
  plan.people.person1.assets.pension = {
    currentValue: 2_000,
    monthlyContribution: 20,
    employerContributionPercent: 0,
  };
  plan.assets.gia = {
    currentValue: 3_000,
    costBasis: 3_000,
    monthlyContribution: 30,
  };
  plan.assets.cash.currentValue = 4_000;
  plan.taxSettings.minimumCashReserve = 4_000;
  plan.taxSettings.optimiseTaxAutomatically = false;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 66,
  };
  plan.spending.buckets = [];
  plan.assumptions = {
    isaRealReturn: 0.1,
    pensionRealReturn: 0.2,
    giaInterestRealYield: 0.01,
    giaDividendRealYield: 0.02,
    giaCapitalGrowthRealYield: 0.03,
    cashInterestRealYield: 0.04,
    inflationRate: 0,
  };

  const year = calculateProjection(plan).yearlyResults[1];

  assert.ok(Math.abs(year.accountInvestmentIncome.isa - 100) < 1e-8);
  assert.ok(Math.abs(year.accountInvestmentIncome.pension - 400) < 1e-8);
  assert.ok(Math.abs(year.accountInvestmentIncome.gia - 90) < 1e-8);
  assert.equal(year.accountInvestmentIncome.cash, 0);
  assert.equal(year.accountNetContributions.isa, 20_000);
  assert.equal(year.accountNetContributions.pension, 0);
  assert.ok(year.accountNetContributions.gia > 0);
  assert.equal(year.accountNetContributions.cash, 0);
});

test("employer pension contributions are added on top of salary", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 41,
    lifeExpectancy: 42,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 40;
  plan.people.person1.income.employment = {
    currentSalary: 50_000,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.secondEmployment.currentSalary = 0;
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0.05,
  };
  plan.assets.gia = { currentValue: 0, costBasis: 0, monthlyContribution: 0 };
  plan.assets.cash.currentValue = 0;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 42,
  };
  plan.spending.buckets = [];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const year = calculateProjection(plan).yearlyResults[1];

  assert.equal(year.contributions.employerPensionContribution, 2_500);
  assert.equal(year.pensionValue, 2_500);
});

test("pension strategy preserves or exhausts pension according to the selected policy", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 67,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment.currentSalary = 0;
  plan.people.person1.income.secondEmployment.currentSalary = 0;
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension.annualAmount = 0;
  plan.people.person1.assets.isa = { currentValue: 1_000, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 1_000,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 1_000, costBasis: 1_000, monthlyContribution: 0 };
  plan.assets.cash.currentValue = 0;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 67,
  };
  plan.taxSettings.minimumCashReserve = 0;
  plan.taxSettings.optimiseTaxAutomatically = false;
  plan.taxSettings.withdrawalPriority = ["cash", "gia", "isa", "pension"];
  plan.spending.buckets = [
    {
      id: "essential",
      name: "Essential spending",
      classification: "essential",
      annualAmount: 500,
      inflationRate: 0,
      startAge: 65,
      endAge: 66,
    },
  ];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const preservedYear = calculateProjection(plan).yearlyResults[1];
  assert.equal(preservedYear.withdrawals.pensionWithdrawal, 0);

  plan.taxSettings.pensionStrategy = "exhaust-first";
  const exhaustFirstYear = calculateProjection(plan).yearlyResults[1];
  assert.ok(exhaustFirstYear.withdrawals.pensionWithdrawal > 0);

  plan.taxSettings.pensionStrategy = "proportional";
  const proportionalYear = calculateProjection(plan).yearlyResults[1];
  assert.ok(proportionalYear.withdrawals.giaWithdrawal > 0);
  assert.ok(proportionalYear.withdrawals.isaWithdrawal > 0);
  assert.ok(proportionalYear.withdrawals.pensionWithdrawal > 0);
});

test("deficits use the configured withdrawal order and report any shortfall", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 68,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 500, costBasis: 500, monthlyContribution: 0 };
  plan.assets.cash = { currentValue: 1_000 };
  plan.taxSettings.minimumCashReserve = 0;
  plan.taxSettings.optimiseTaxAutomatically = false;
  plan.assets.otherAssets = { currentValue: 0 };
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 68,
  };
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension = { annualAmount: 0 };
  plan.spending.buckets = [
    {
      id: "essential",
      name: "Essential spending",
      classification: "essential",
      annualAmount: 1_700,
      inflationRate: 0,
      startAge: 65,
      endAge: 68,
    },
  ];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const projection = calculateProjection(plan);
  const firstRetirementYear = projection.yearlyResults[1];

  assert.equal(firstRetirementYear.withdrawals.cashWithdrawal, 1_000);
  assert.equal(firstRetirementYear.withdrawals.giaWithdrawal, 500);
  assert.equal(firstRetirementYear.accountNetContributions.cash, -1_000);
  assert.equal(firstRetirementYear.accountNetContributions.gia, -500);
  assert.equal(firstRetirementYear.unfundedShortfall, 200);
  assert.equal(projection.summary.ageAssetsRunOut, 66);
  assert.equal(projection.summary.status, "red");
});

test("scheduled mortgage payments reduce the balance before mortgage maturity", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 67,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 0, costBasis: 0, monthlyContribution: 0 };
  plan.assets.cash = { currentValue: 2_000 };
  plan.taxSettings.minimumCashReserve = 0;
  plan.assets.otherAssets = { currentValue: 0 };
  plan.assets.mortgage = {
    outstandingBalance: 1_000,
    interestRate: 0,
    monthlyPayment: 100,
    mortgageEndAge: 66,
  };
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension = { annualAmount: 0 };
  plan.taxSettings.optimiseTaxAutomatically = false;
  plan.spending.buckets = [];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const yearAtAge66 = calculateProjection(plan).yearlyResults[1];

  assert.equal(yearAtAge66.mortgagePayment, 1_000);
  assert.equal(yearAtAge66.mortgageBalance, 0);
  assert.equal(yearAtAge66.cashValue, 1_000);
});

test("mortgage maturity repays available GIA and rolls any remainder", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 68,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment.currentSalary = 0;
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension.annualAmount = 0;
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = {
    currentValue: 10_000,
    costBasis: 10_000,
    monthlyContribution: 0,
  };
  plan.assets.cash.currentValue = 0;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 20_000,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 66,
  };
  plan.mortgageConfiguration.endOfTermTreatment = "repay-from-gia";
  plan.taxSettings.accumulationPriority = ["gia", "isa", "pension", "cash"];
  plan.spending.buckets = [];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const years = calculateProjection(plan).yearlyResults;

  assert.equal(years[2].mortgageGIARepayment, 10_000);
  assert.equal(years[2].giaValue, 0);
  assert.ok(years[2].mortgageBalance > 10_000);
  assert.equal(years[3].mortgageGIARepayment, 0);
  assert.ok(years[3].mortgageBalance > years[2].mortgageBalance);
});

test("ISA contributions use surplus then available GIA assets", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 41,
    lifeExpectancy: 42,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 40;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment = {
    currentSalary: 1_000,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension.annualAmount = 0;
  plan.people.person1.assets.isa = {
    currentValue: 0,
    monthlyContribution: 1_000,
  };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = {
    currentValue: 5_000,
    costBasis: 5_000,
    monthlyContribution: 0,
  };
  plan.assets.cash.currentValue = 0;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 42,
  };
  plan.taxSettings.minimumCashReserve = 0;
  plan.taxSettings.optimiseTaxAutomatically = false;
  plan.spending.buckets = [
    {
      id: "essential",
      name: "Essential spending",
      classification: "essential",
      annualAmount: 900,
      inflationRate: 0,
      startAge: 40,
      endAge: 40,
    },
  ];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const year = calculateProjection(plan).yearlyResults[1];

  assert.ok(Math.abs(year.contributions.isaContribution - 5_100) < 0.01);
  assert.equal(year.contributions.isaContributionFunding.cash, 100);
  assert.equal(year.contributions.isaContributionFunding.gia, 5_000);
  assert.equal(year.withdrawals.giaWithdrawal, 5_000);
  assert.equal(year.unfundedShortfall, 0);
});

test("affordable mortgage overpayments reduce future interest and balance", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 41,
    lifeExpectancy: 42,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 40;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.statePension.annualAmount = 0;
  plan.people.person1.income.otherIncome = {
    rentalIncome: 0,
    otherIncome: 50_000,
  };
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 0, costBasis: 0, monthlyContribution: 0 };
  plan.assets.cash.currentValue = 100_000;
  plan.assets.mortgage = {
    outstandingBalance: 100_000,
    interestRate: 0.12,
    monthlyPayment: 1_000,
    mortgageEndAge: 42,
  };
  plan.spending.buckets = [];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const baseline = calculateProjection(plan).yearlyResults;
  plan.mortgageConfiguration.annualMortgageOverpaymentTarget = 5_000;
  const projected = calculateProjection(plan).yearlyResults;
  const withoutOverpayments = baseline[1];
  const withOverpayments = projected[1];

  assert.ok(withOverpayments.mortgagePayment > withoutOverpayments.mortgagePayment);
  assert.ok(withOverpayments.mortgageBalance < withoutOverpayments.mortgageBalance);
  const baselineInterest =
    baseline[2].mortgagePayment -
    (baseline[1].mortgageBalance - baseline[2].mortgageBalance);
  const overpaidInterest =
    projected[2].mortgagePayment -
    (projected[1].mortgageBalance - projected[2].mortgageBalance);
  assert.ok(overpaidInterest < baselineInterest);

  const noSurplusPlan = structuredClone(plan);
  noSurplusPlan.people.person1.income.otherIncome = {
    rentalIncome: 0,
    otherIncome: 0,
  };
  const withoutSurplus = calculateProjection(noSurplusPlan).yearlyResults[1];
  assert.equal(withoutSurplus.mortgageOverpayment, 0);
  assert.equal(withoutSurplus.mortgagePayment, baseline[1].mortgagePayment);
});

test("scenarios adjust returns without mutating plan assumptions", () => {
  const plan = createSampleRetirementPlan();
  const projection = calculateProjection(plan, "conservative");

  assert.ok(Math.abs(projection.effectiveAssumptions.isaRealReturn - 0.005) < 1e-12);
  assert.equal(plan.assumptions.isaRealReturn, 0.025);
});

test("non-salary income is uprated with inflation from the current age", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 67,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 66;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 67,
  };
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.otherIncome = {
    rentalIncome: 100,
    otherIncome: 100,
  };
  plan.people.person1.income.statePension = { annualAmount: 100 };
  plan.spending.buckets = [];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0.1,
  };

  const projection = calculateProjection(plan);
  const yearAtAge67 = projection.yearlyResults[2];

  assert.ok(Math.abs(yearAtAge67.rentalIncome - 110) < 1e-12);
  assert.ok(Math.abs(yearAtAge67.otherIncome - 110) < 1e-12);
  assert.ok(Math.abs(yearAtAge67.statePensionIncome - 110) < 1e-12);
});

test("final estate below £50,000 is amber; exactly £50,000 is green", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 67,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 0, costBasis: 0, monthlyContribution: 0 };
  plan.assets.cash = { currentValue: 49_999 };
  plan.assets.otherAssets = { currentValue: 0 };
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 67,
  };
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension = { annualAmount: 0 };
  plan.spending.buckets = [];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  assert.equal(calculateProjection(plan).summary.status, "amber");
  plan.assets.cash.currentValue = 50_000;
  assert.equal(calculateProjection(plan).summary.status, "green");
});

test("invalid age ordering is rejected", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails.retirementAge = plan.people.person1.income.currentAge;

  assert.throws(() => calculateProjection(plan), /current age < retirement age/);
});

test("second / post retirement employment and generated investment income flow through tax", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 41,
    lifeExpectancy: 42,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 40;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = {
    currentValue: 20_000,
    costBasis: 20_000,
    monthlyContribution: 0,
  };
  plan.assets.cash = { currentValue: 0 };
  plan.assets.otherAssets = { currentValue: 0 };
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 42,
  };
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.secondEmployment = {
    currentSalary: 20_000,
    annualSalaryGrowthRate: 0,
    startAge: 40,
    startAtRetirementAge: false,
    endAge: 41,
  };
  plan.taxSettings.optimiseTaxAutomatically = false;
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension = { annualAmount: 0 };
  plan.spending.buckets = [];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0.01,
    giaDividendRealYield: 0.02,
    giaCapitalGrowthRealYield: 0.03,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const year = calculateProjection(plan).yearlyResults[1];

  assert.equal(year.secondSalaryIncome, 20_000);
  assert.ok(Math.abs(year.interestIncome - 200) < 1e-10);
  assert.ok(Math.abs(year.dividendIncome - 400) < 1e-10);
  assert.ok(year.giaValue > 0);
  assert.ok(Math.abs(year.giaValue - (20_600 - year.contributions.isaContributionFunding.gia)) < 0.01);
  assert.ok(year.contributions.isaContribution > 0);
  assert.ok(Math.abs(year.tax.nationalInsurance - 594.4) < 1e-10);
  assert.ok(year.tax.totalTax > year.tax.nationalInsurance);
});

test("pension withdrawals gross up to cover spending after income tax", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 67,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 30_000,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = {
    currentValue: 0,
    costBasis: 0,
    monthlyContribution: 0,
  };
  plan.assets.cash = { currentValue: 0 };
  plan.assets.otherAssets = { currentValue: 0 };
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 67,
  };
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.secondEmployment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
    startAge: 65,
    startAtRetirementAge: false,
    endAge: 65,
  };
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension = { annualAmount: 0 };
  plan.spending.buckets = [
    {
      id: "essential",
      name: "Essential spending",
      classification: "essential",
      annualAmount: 20_000,
      inflationRate: 0,
      startAge: 65,
      endAge: 66,
    },
  ];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const year = calculateProjection(plan).yearlyResults[1];

  assert.ok(Math.abs(year.pensionDrawdownIncome - 20_571.77) < 0.01);
  assert.ok(Math.abs(year.tax.incomeTax - 571.77) < 0.01);
  assert.ok(Math.abs(year.pensionTaxFreeWithdrawals.person1 - year.pensionDrawdownIncome * 0.25) < 0.01);
  assert.ok(Math.abs(year.netCashflow + year.withdrawals.pensionWithdrawal) < 0.01);
  assert.equal(year.unfundedShortfall, 0);

  plan.taxSettings.usePensionTaxFreeCash = false;
  const fullyTaxable = calculateProjection(plan).yearlyResults[1];
  assert.ok(Math.abs(fullyTaxable.pensionDrawdownIncome - 21_857.5) < 0.01);
  assert.ok(Math.abs(fullyTaxable.tax.incomeTax - 1_857.5) < 0.01);
  assert.equal(fullyTaxable.pensionTaxFreeWithdrawals.person1, 0);
});

test("selling GIA investments realizes proportional gains and includes CGT", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 67,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = {
    currentValue: 20_000,
    costBasis: 10_000,
    monthlyContribution: 0,
  };
  plan.assets.cash = { currentValue: 0 };
  plan.assets.otherAssets = { currentValue: 0 };
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 67,
  };
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.secondEmployment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
    startAge: 65,
    startAtRetirementAge: false,
    endAge: 65,
  };
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension = { annualAmount: 0 };
  plan.spending.buckets = [
    {
      id: "essential",
      name: "Essential spending",
      classification: "essential",
      annualAmount: 10_000,
      inflationRate: 0,
      startAge: 65,
      endAge: 66,
    },
  ];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };
  plan.taxSettings.withdrawalPriority = ["gia", "cash", "isa", "pension"];
  plan.taxSettings.minimumCashReserve = 0;
  plan.taxSettings.optimiseTaxAutomatically = false;

  const year = calculateProjection(plan).yearlyResults[1];

  assert.ok(year.realizedCapitalGains > 5_000);
  assert.ok(year.tax.capitalGainsTax > 360);
  assert.equal(year.unfundedShortfall, 0);
});

test("negative real cash yields are accepted and reduce projected cash", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 67,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = {
    currentValue: 0,
    costBasis: 0,
    monthlyContribution: 0,
  };
  plan.assets.cash = { currentValue: 1_000 };
  plan.taxSettings.minimumCashReserve = 0;
  plan.assets.otherAssets = { currentValue: 0 };
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 67,
  };
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.secondEmployment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
    startAge: 65,
    startAtRetirementAge: false,
    endAge: 65,
  };
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension = { annualAmount: 0 };
  plan.spending.buckets = [];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: -0.05,
    inflationRate: 0.025,
  };

  const year = calculateProjection(plan).yearlyResults[1];

  assert.ok(Math.abs(year.interestIncome + 26.25) < 1e-10);
  assert.ok(Math.abs(year.cashValue - 973.75) < 1e-6);
  assert.equal(year.tax.totalTax, 0);
});

test("joint households calculate tax separately and advance each person's age", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 41,
    lifeExpectancy: 42,
    householdType: "joint",
  };
  plan.people.person1.income.currentAge = 40;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment.currentSalary = 20_000;
  plan.taxSettings.optimiseTaxAutomatically = false;
  plan.people.person2.income.currentAge = 38;
  plan.people.person2.income.statePensionAge = 120;
  plan.people.person2.income.employment.currentSalary = 30_000;
  plan.people.person1.assets.isa = { currentValue: 10_000, monthlyContribution: 0 };
  plan.people.person2.assets.isa = { currentValue: 20_000, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.people.person2.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 0, costBasis: 0, monthlyContribution: 0 };
  plan.assets.cash = { currentValue: 0 };
  plan.assets.otherAssets = { currentValue: 0 };
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 42,
  };
  plan.spending.buckets = [];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const projection = calculateProjection(plan);
  const firstYear = projection.yearlyResults[1];

  assert.equal(firstYear.personIncomes.person1.age, 40);
  assert.equal(firstYear.personIncomes.person2.age, 38);
  assert.equal(projection.yearlyResults[2].personIncomes.person1.age, 41);
  assert.equal(projection.yearlyResults[2].personIncomes.person2.age, 39);
  assert.equal(firstYear.personTaxes.person1.grossIncome, 20_000);
  assert.equal(firstYear.personTaxes.person2.grossIncome, 30_000);
  assert.equal(firstYear.tax.grossIncome, 50_000);
  assert.ok(firstYear.personIsaValues.person1 > 10_000);
  assert.ok(firstYear.personIsaValues.person2 > 20_000);
  assert.equal(
    firstYear.tax.totalTax,
    firstYear.personTaxes.person1.totalTax +
      firstYear.personTaxes.person2.totalTax,
  );
});

test("joint pension withdrawals are allocated proportionally and taxed per person", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 41,
    lifeExpectancy: 42,
    householdType: "joint",
  };
  plan.people.person1.income.currentAge = 40;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment.currentSalary = 0;
  plan.people.person1.income.statePension.annualAmount = 0;
  plan.people.person2.income.currentAge = 38;
  plan.people.person2.income.statePensionAge = 120;
  plan.people.person2.income.employment.currentSalary = 0;
  plan.people.person2.income.statePension.annualAmount = 0;
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person2.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 10_000,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.people.person2.assets.pension = {
    currentValue: 10_000,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 0, costBasis: 0, monthlyContribution: 0 };
  plan.assets.cash = { currentValue: 0 };
  plan.assets.otherAssets = { currentValue: 0 };
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 42,
  };
  plan.spending.buckets = [
    {
      id: "essential",
      name: "Essential spending",
      classification: "essential",
      annualAmount: 18_000,
      inflationRate: 0,
      startAge: 40,
      endAge: 41,
    },
  ];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const year = calculateProjection(plan).yearlyResults[1];

  assert.ok(
    Math.abs(year.withdrawals.byPerson.person1.pensionWithdrawal - 9_000) <
      0.01,
  );
  assert.ok(
    Math.abs(year.withdrawals.byPerson.person2.pensionWithdrawal - 9_000) <
      0.01,
  );
  assert.equal(year.personTaxes.person1.incomeTax, 0);
  assert.equal(year.personTaxes.person2.incomeTax, 0);
  assert.equal(year.unfundedShortfall, 0);
});

test("surplus fills the ISA before the GIA without adding personal pension contributions", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 67,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment = {
    currentSalary: 30_000,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.secondEmployment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
    startAge: 65,
    startAtRetirementAge: false,
    endAge: 66,
  };
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension = { annualAmount: 0 };
  plan.people.person1.assets.isa = {
    currentValue: 0,
    monthlyContribution: 20_000 / 12,
  };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 0, costBasis: 0, monthlyContribution: 0 };
  plan.assets.cash.currentValue = 0;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 66,
  };
  plan.spending.buckets = [];
  plan.taxSettings.minimumCashReserve = 0;
  plan.taxSettings.accumulationPriority = ["pension", "isa", "gia", "cash"];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const baselinePlan = structuredClone(plan);
  baselinePlan.taxSettings.optimiseTaxAutomatically = false;
  const baselineYear = calculateProjection(baselinePlan).yearlyResults[1];
  const year = calculateProjection(plan).yearlyResults[1];

  assert.equal(year.contributions.isaContribution, 20_000);
  assert.equal(year.contributions.pensionContribution, 0);
  assert.equal(year.tax.incomeTax, baselineYear.tax.incomeTax);
  assert.ok(year.contributions.giaContribution > 0);
  plan.taxSettings.accumulationPriority = ["gia", "isa", "pension", "cash"];
  const giaFirst = calculateProjection(plan).yearlyResults[1];
  assert.equal(giaFirst.contributions.isaContribution, 0);
  assert.ok(giaFirst.contributions.giaContribution > 20_000);
});

test("cash above the reserve is invested by accumulation priority", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 66,
    lifeExpectancy: 67,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 65;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.secondEmployment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
    startAge: 65,
    startAtRetirementAge: false,
    endAge: 65,
  };
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension = { annualAmount: 0 };
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 0, costBasis: 0, monthlyContribution: 0 };
  plan.assets.cash.currentValue = 35_000;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 66,
  };
  plan.spending.buckets = [];
  plan.taxSettings.minimumCashReserve = 10_000;
  plan.taxSettings.optimiseTaxAutomatically = false;
  plan.taxSettings.accumulationPriority = ["isa", "gia", "pension", "cash"];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const year = calculateProjection(plan).yearlyResults[1];

  assert.equal(year.contributions.isaContribution, 20_000);
  assert.equal(year.contributions.giaContribution, 5_000);
  assert.equal(year.cashValue, 10_000);
  assert.equal(year.accountNetContributions.cash, -25_000);
  assert.equal(year.accountWithdrawals.cash, 25_000);
  assert.equal(year.contributions.isaContributionFunding.cash, 20_000);
  assert.equal(year.reconciliation.isReconciled, true);

  plan.taxSettings.accumulationPriority = ["gia", "isa", "pension", "cash"];
  const giaFirst = calculateProjection(plan).yearlyResults[1];
  assert.equal(giaFirst.contributions.isaContribution, 0);
  assert.equal(giaFirst.contributions.giaContribution, 25_000);
  assert.equal(giaFirst.cashValue, 10_000);
  assert.equal(giaFirst.giaCostBasis, 25_000);
  assert.equal(giaFirst.reconciliation.isReconciled, true);

  plan.assets.cash.currentValue = 5_000;
  const belowReserve = calculateProjection(plan).yearlyResults[1];
  assert.equal(belowReserve.contributions.giaContribution, 0);
  assert.equal(belowReserve.cashValue, 5_000);
});

test("cash above reserve is used before GIA while the reserve is kept for last", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 46,
    lifeExpectancy: 47,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 45;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.statePension.annualAmount = 0;
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = {
    currentValue: 20_000,
    costBasis: 20_000,
    monthlyContribution: 0,
  };
  plan.assets.cash.currentValue = 15_000;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 47,
  };
  plan.spending.buckets = [
    {
      id: "essential",
      name: "Essential spending",
      classification: "essential",
      annualAmount: 7_000,
      inflationRate: 0,
      startAge: 45,
      endAge: 45,
    },
  ];
  plan.taxSettings.minimumCashReserve = 10_000;
  plan.taxSettings.accumulationPriority = ["gia", "isa", "pension", "cash"];
  plan.taxSettings.optimiseTaxAutomatically = false;
  plan.taxSettings.withdrawalPriority = ["cash", "gia", "isa", "pension"];
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const year = calculateProjection(plan).yearlyResults[1];

  assert.equal(year.withdrawals.cashWithdrawal, 5_000);
  assert.equal(year.withdrawals.giaWithdrawal, 2_000);
  assert.equal(year.cashValue, 10_000);
  assert.equal(year.unfundedShortfall, 0);

  plan.taxSettings.withdrawalPriority = ["gia", "cash", "pension", "isa"];
  const giaFirst = calculateProjection(plan).yearlyResults[1];
  assert.equal(giaFirst.withdrawals.giaWithdrawal, 7_000);
  assert.equal(giaFirst.withdrawals.cashWithdrawal, 0);
  assert.equal(giaFirst.cashValue, 15_000);
});

test("automatic withdrawal selection avoids unnecessary taxable GIA gains", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 46,
    lifeExpectancy: 47,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 45;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment = {
    currentSalary: 0,
    annualSalaryGrowthRate: 0,
  };
  plan.people.person1.income.statePension.annualAmount = 0;
  plan.people.person1.assets.isa = {
    currentValue: 10_000,
    monthlyContribution: 0,
  };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = {
    currentValue: 10_000,
    costBasis: 0,
    monthlyContribution: 0,
  };
  plan.assets.cash.currentValue = 0;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 47,
  };
  plan.spending.buckets = [
    {
      id: "essential",
      name: "Essential spending",
      classification: "essential",
      annualAmount: 10_000,
      inflationRate: 0,
      startAge: 45,
      endAge: 45,
    },
  ];
  plan.taxSettings.minimumCashReserve = 0;
  plan.taxSettings.accumulationPriority = ["gia", "isa", "pension", "cash"];
  plan.taxSettings.optimiseTaxAutomatically = true;
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const year = calculateProjection(plan).yearlyResults[1];

  assert.equal(year.withdrawals.isaWithdrawal, 10_000);
  assert.equal(year.withdrawals.giaWithdrawal, 0);
  assert.equal(year.tax.capitalGainsTax, 0);
});
