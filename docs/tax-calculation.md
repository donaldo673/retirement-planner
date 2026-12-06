# Tax and investment calculation model

The planner estimates annual UK income tax, employee Class 1 National
Insurance, and Capital Gains Tax separately for each person. It uses 2026/27
rules as its base; projection years map one-for-one to tax years from 2026/27
onward.

## Included

- England, Wales, and Northern Ireland use the same non-savings income tax
  bands; Scotland uses its 2026/27 bands. Savings and dividend income use
  UK-wide rates.
- The standard Personal Allowance, its income taper, savings starting rate and
  Personal Savings Allowance, dividend allowance, and current savings/dividend
  tax rates are included.
- Employee National Insurance is estimated annually for each employment
  separately for each person and stops at that person's State Pension age.
- Joint households are modeled as two independent taxpayers with separate
  personal allowances, income-tax bands, and National Insurance calculations.
  Each person has their own ISA and pension balances and contributions.
- State Pension, taxable rental profit, other taxable income, and the taxable
  portion of private pension withdrawals are included in taxable income.
  Pension withdrawals do not attract employee National Insurance. When the
  household tax-free cash setting is enabled, the model assumes eligible phased
  withdrawals: up to 25% of each withdrawal is tax-free, limited by each
  person's remaining standard £268,275 lump-sum allowance. Enter tax-free cash
  already counted against that allowance. When disabled,
  withdrawals are fully taxable. New plans enable the setting; saved plans
  without it retain their previous fully taxable behaviour.
- The pension percentage is an additional contribution on top of salary, not
  deducted from take-home pay. Each person's contribution is capped at the
  £60,000 annual allowance, tapered when threshold income exceeds £200,000 and
  adjusted income exceeds £260,000. The minimum tapered allowance is £10,000.
  Adjusted income includes the modeled additional pension contribution, so
  the cap is calculated together with the contribution.
- GIA interest and dividends are generated from real-yield assumptions and
  taxed as income. ISA and pension investment returns are tax-sheltered.
- GIA capital growth is untaxed until withdrawal. Realized gains use the
  supplied cost basis proportionally and the annual CGT exemption and rates.
  GIA/cash interest, dividends, and realized gains are attributed to Person 1.
- Surplus first tops up the cash reserve and funds any affordable mortgage
  overpayment. Surplus and existing cash above the reserve are then invested
  in the chosen ISA/GIA order in years without a cashflow deficit. ISA contributions are
  capped at £20,000 per person; the GIA has no modeled contribution limit.
  With ISA first, remaining GIA investments are sold to fill unused ISA
  allowances after spending and deficit funding. Any additional capital gains
  tax is paid from the sale proceeds. With GIA first, no surplus remains to
  contribute to the ISA and no GIA-to-ISA transfer is made. Existing ISA,
  GIA and personal pension monthly-contribution fields in saved plans are
  retained for compatibility but no longer determine allocations.
- By default, deficits use cash above the reserve, GIA, pension up to the
  higher-rate income threshold, then ISA. Remaining pension and then the cash
  reserve are available as last resorts. The selected withdrawal order and
  pension strategy can change this order; automatic optimisation compares
  account orders. Pension and GIA withdrawals can increase tax, which is
  included in the funding calculation.
- The annual mortgage overpayment target is paid only from surplus remaining
  after spending, standard mortgage payments, and reserve funding. Mortgage
  maturity either carries the remaining balance
  forward at the assumed future rate or repays as much as available GIA assets
  allow, rolling over any remainder. GIA-funded repayments reduce GIA assets
  and may realize taxable gains.
- If resources cannot cover planned spending and mortgage payments, spending
  is treated as unfunded first; any remaining unpaid mortgage payment is
  retained in the mortgage balance instead of reducing the debt. The annual
  mortgage interest calculation assumes the scheduled payment pattern and
  adds unpaid amounts back at year-end; missed-payment interest is therefore
  reflected from the following year.
- Thresholds remain fixed through 2027/28 and are indexed from 2028/29 using
  the plan's general inflation assumption. Rates are not inflation-adjusted.

Real yields are converted to nominal rates using
`(1 + inflation) × (1 + real yield) - 1`. A negative real yield can still
produce a positive nominal yield when inflation is higher. Negative nominal
interest or dividend amounts reduce available cash flow but are not treated as
deductible tax losses. Negative capital growth reduces the GIA value. A
realized loss is not taxed or carried forward.

## Annual ledger and reconciliation

Every projection row, including the opening snapshot, is an
`AnnualCashflowLedger`. It records opening and closing balances, retained
growth, income, tax, spending, mortgage payments, account withdrawals and
contributions, and reconciliation differences. Investment interest and
dividends are cashflow income; they are not also counted as retained account
growth. Pension drawdown is a withdrawal for cashflow purposes, although its
taxable portion is also pension income for the tax calculation.

The ledger checks each account as opening balance plus retained growth plus
contributions minus withdrawals. For the household cashflow, external income,
additional pension funding, withdrawals, and unfunded costs (excluding
unpaid mortgage amounts) equal tax, planned spending, actual mortgage
payments, and contributions. The asset bridge adds retained growth, external
income, additional pension funding, and those unfunded costs to opening assets,
then deducts tax, planned spending, and actual mortgage payments. Internal
contributions and withdrawals cancel rather than being counted as new wealth.
The net-worth bridge also accounts for mortgage interest and changes in debt.
Differences over one penny raise an error instead of being silently hidden.

## Important limitations

This is a planning estimate, not a tax return calculation or tax advice. The
automatic account choices are annual, greedy estimates rather than a global
optimisation across every future tax year. The pension allowance is based only
on the modeled income and contributions. It does not account for pension
carry-forward, pension savings outside this plan, defined-benefit pension
inputs, salary-sacrifice adjustments, or the money purchase annual allowance
after flexible access. It does not model already-crystallised pension balances,
protected or enhanced lump-sum allowances, small-pot exemptions, pension
access-age restrictions, or different tax-free settings for each person.
The tax-free setting assumes all projected withdrawals are eligible for phased
tax-free cash; disable it for withdrawals without that entitlement. It also
does not model employer National Insurance, marriage or other personal allowances,
property/trading allowances, foreign income, capital-loss carryforwards, or
share-identification rules for CGT (including same-day and 30-day matching).
Investment income is generated from annual real yields, rather than individual
holdings or transaction history. ISA withdrawals and pension withdrawals
outside the basic-rate headroom stage are allocated proportionally across each
person's balances. During that stage, pension withdrawals are limited by each
person's own tax-band headroom. Pension withdrawals are taxed separately for
each person. A single household ignores the Person 2 projection.

Tax values are maintained in
[uk-tax.ts](../src/lib/calculations/uk-tax.ts). Review and update them against
current HMRC guidance when tax rules change:

- [Income Tax rates and Personal Allowances](https://www.gov.uk/income-tax-rates)
- [Scottish Income Tax](https://www.gov.uk/scottish-income-tax)
- [Employer rates and thresholds for 2026/27](https://www.gov.uk/guidance/rates-and-thresholds-for-employers-2026-to-2027)
- [Tax on dividends](https://www.gov.uk/tax-on-dividends)
- [Tax on savings interest](https://www.gov.uk/apply-tax-free-interest-on-savings/how-much-is-tax-free)
- [Capital Gains Tax rates](https://www.gov.uk/capital-gains-tax/rates) and
  [allowances](https://www.gov.uk/capital-gains-tax/allowances)
- [Pension schemes rates and annual allowance](https://www.gov.uk/government/publications/rates-and-allowances-pension-schemes/pension-schemes-rates)
- [Tax-free pension lump sums](https://www.gov.uk/tax-on-pension/tax-free)
- [Autumn Budget 2024: personal tax thresholds](https://www.gov.uk/government/publications/autumn-budget-2024/autumn-budget-2024-html)
