import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as crypto from 'crypto';

const Decimal = Prisma.Decimal;
type Dec = Prisma.Decimal;

export type RoundingModeKey = 'NEAREST_UNIT' | 'TWO_DECIMALS' | 'CEIL_UNIT';
export type WageTypeKey = 'MONTHLY' | 'HOURLY' | 'DAILY';
export type LopDayBasisKey = 'CALENDAR_DAYS' | 'WORKING_DAYS' | 'FIXED_30_DAYS';

// ============================================================================
// Decimal Helpers & Formatting
// ============================================================================

export function D(value: Prisma.Decimal.Value | null | undefined): Dec {
  if (value === null || value === undefined || value === '') return new Decimal(0);
  if (value instanceof Decimal) return value;
  return new Decimal(value);
}

export function roundMoney(value: Prisma.Decimal.Value, mode: RoundingModeKey = 'TWO_DECIMALS'): Dec {
  const d = D(value);
  if (mode === 'NEAREST_UNIT') {
    return d.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toDecimalPlaces(2);
  }
  if (mode === 'CEIL_UNIT') {
    if (d.isNegative()) {
      return d.toDecimalPlaces(0, Decimal.ROUND_FLOOR).toDecimalPlaces(2);
    }
    return d.toDecimalPlaces(0, Decimal.ROUND_CEIL).toDecimalPlaces(2);
  }
  return d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function toMoneyString(value: Prisma.Decimal.Value): string {
  return D(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function toMoneyNumber(value: Prisma.Decimal.Value): number {
  return Number(toMoneyString(value));
}

export function maskCurrency(currency = 'INR'): string {
  const symbol = currencySymbol(currency);
  return `${symbol} ••••••`;
}

export function currencySymbol(currency = 'INR'): string {
  switch ((currency || 'INR').toUpperCase()) {
    case 'INR':
      return '₹';
    case 'USD':
      return '$';
    case 'EUR':
      return '€';
    case 'GBP':
      return '£';
    case 'AED':
      return 'AED ';
    default:
      return `${currency.toUpperCase()} `;
  }
}

export function computeSnapshotHash(payload: unknown): string {
  const canonical = stableStringify(payload);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (value instanceof Decimal) return JSON.stringify(value.toString());
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function wordsBelowThousand(n: number): string {
  if (n === 0) return '';
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
  return `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${wordsBelowThousand(n % 100)}` : ''}`;
}

export function amountInWords(amount: Prisma.Decimal.Value, currency = 'INR'): string {
  const d = D(amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const negative = d.isNegative();
  const abs = d.abs();
  const whole = Math.floor(abs.toNumber());
  const frac = Math.round(abs.minus(whole).times(100).toNumber());
  const curr = (currency || 'INR').toUpperCase();

  let wholeText = 'Zero';
  if (whole > 0) {
    if (curr === 'INR') {
      const parts: string[] = [];
      const crores = Math.floor(whole / 10_000_000);
      const lakhs = Math.floor((whole % 10_000_000) / 100_000);
      const thousands = Math.floor((whole % 100_000) / 1_000);
      const rest = whole % 1_000;
      if (crores > 0) parts.push(`${wordsBelowThousand(crores)} Crore`);
      if (lakhs > 0) parts.push(`${wordsBelowThousand(lakhs)} Lakh`);
      if (thousands > 0) parts.push(`${wordsBelowThousand(thousands)} Thousand`);
      if (rest > 0) parts.push(wordsBelowThousand(rest));
      wholeText = parts.join(' ');
    } else {
      const parts: string[] = [];
      const billions = Math.floor(whole / 1_000_000_000);
      const millions = Math.floor((whole % 1_000_000_000) / 1_000_000);
      const thousands = Math.floor((whole % 1_000_000) / 1_000);
      const rest = whole % 1_000;
      if (billions > 0) parts.push(`${wordsBelowThousand(billions)} Billion`);
      if (millions > 0) parts.push(`${wordsBelowThousand(millions)} Million`);
      if (thousands > 0) parts.push(`${wordsBelowThousand(thousands)} Thousand`);
      if (rest > 0) parts.push(wordsBelowThousand(rest));
      wholeText = parts.join(' ');
    }
  }

  const majorUnit = curr === 'INR' ? 'Rupees' : curr === 'USD' ? 'Dollars' : curr === 'EUR' ? 'Euros' : curr === 'GBP' ? 'Pounds' : curr;
  const minorUnit = curr === 'INR' ? 'Paise' : 'Cents';
  const prefix = negative ? 'Minus ' : '';
  if (frac > 0) {
    return `${prefix}${majorUnit} ${wholeText} and ${wordsBelowThousand(frac)} ${minorUnit} Only`;
  }
  return `${prefix}${majorUnit} ${wholeText} Only`;
}

// ============================================================================
// Restricted, Validated Formula Calculation Engine (Pure AST — Zero eval)
// ============================================================================

export const BASE_FORMULA_VARIABLES: ReadonlySet<string> = new Set([
  'CTC',
  'ANNUAL_CTC',
  'MONTHLY_CTC',
  'GROSS',
  'BASIC',
  'PAYABLE_DAYS',
  'CALENDAR_DAYS',
  'WORKING_DAYS',
  'LOP_DAYS',
  'PAID_HOURS',
  'OVERTIME_HOURS',
  'HOURLY_RATE',
  'DAILY_RATE',
  'TENURE_MONTHS',
]);

const ALLOWED_FUNCTIONS: ReadonlySet<string> = new Set([
  'MIN',
  'MAX',
  'ROUND',
  'FLOOR',
  'CEIL',
  'IF',
  'CLAMP',
]);

const MAX_FORMULA_LENGTH = 512;
const MAX_FORMULA_TOKENS = 128;
const MAX_FORMULA_DEPTH = 16;

type TokenType = 'NUMBER' | 'IDENT' | 'OP' | 'LPAREN' | 'RPAREN' | 'COMMA' | 'EOF';
interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

type AstNode =
  | { kind: 'number'; value: Dec }
  | { kind: 'ident'; name: string }
  | { kind: 'unary'; op: '-'; arg: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode }
  | { kind: 'call'; fn: string; args: AstNode[] };

function tokenizeFormula(expr: string): Token[] {
  if (!expr || typeof expr !== 'string') {
    throw new BadRequestException({ code: 'INVALID_FORMULA', message: 'Formula expression cannot be empty.' });
  }
  const trimmed = expr.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_FORMULA_LENGTH) {
    throw new BadRequestException({
      code: 'INVALID_FORMULA',
      message: `Formula must be between 1 and ${MAX_FORMULA_LENGTH} characters.`,
    });
  }

  const tokens: Token[] = [];
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (tokens.length >= MAX_FORMULA_TOKENS) {
      throw new BadRequestException({
        code: 'INVALID_FORMULA',
        message: `Formula exceeds maximum complexity (${MAX_FORMULA_TOKENS} tokens).`,
      });
    }
    if (/[0-9.]/.test(ch)) {
      const start = i;
      let dotCount = 0;
      while (i < trimmed.length && /[0-9.]/.test(trimmed[i])) {
        if (trimmed[i] === '.') dotCount++;
        i++;
      }
      const raw = trimmed.slice(start, i);
      if (dotCount > 1 || raw === '.') {
        throw new BadRequestException({
          code: 'INVALID_FORMULA',
          message: `Invalid number "${raw}" at position ${start}.`,
        });
      }
      tokens.push({ type: 'NUMBER', value: raw, pos: start });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < trimmed.length && /[A-Za-z0-9_]/.test(trimmed[i])) i++;
      tokens.push({ type: 'IDENT', value: trimmed.slice(start, i).toUpperCase(), pos: start });
      continue;
    }
    const two = trimmed.slice(i, i + 2);
    if (two === '>=' || two === '<=' || two === '==' || two === '!=') {
      tokens.push({ type: 'OP', value: two, pos: i });
      i += 2;
      continue;
    }
    if ('+-*/%><'.includes(ch)) {
      tokens.push({ type: 'OP', value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: '(', pos: i });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ')', pos: i });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ',', pos: i });
      i++;
      continue;
    }
    throw new BadRequestException({
      code: 'INVALID_FORMULA',
      message: `Disallowed character "${ch}" at position ${i}. Only numbers, identifiers, operators, and whitelisted functions are allowed.`,
    });
  }
  tokens.push({ type: 'EOF', value: '', pos: trimmed.length });
  return tokens;
}

class FormulaParser {
  private idx = 0;
  readonly referencedVariables = new Set<string>();

  constructor(
    private readonly tokens: Token[],
    private readonly allowedIdentifiers: ReadonlySet<string>,
  ) {}

  private peek(): Token {
    return this.tokens[this.idx] || { type: 'EOF', value: '', pos: -1 };
  }

  private consume(): Token {
    return this.tokens[this.idx++];
  }

  parse(): AstNode {
    const node = this.parseComparison(0);
    if (this.peek().type !== 'EOF') {
      throw new BadRequestException({
        code: 'INVALID_FORMULA',
        message: `Unexpected token "${this.peek().value}" at position ${this.peek().pos}.`,
      });
    }
    return node;
  }

  private checkDepth(depth: number) {
    if (depth > MAX_FORMULA_DEPTH) {
      throw new BadRequestException({
        code: 'INVALID_FORMULA',
        message: `Formula nesting exceeds maximum depth of ${MAX_FORMULA_DEPTH}.`,
      });
    }
  }

  private parseComparison(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseAddSub(depth);
    while (this.peek().type === 'OP' && ['>', '<', '>=', '<=', '==', '!='].includes(this.peek().value)) {
      const op = this.consume().value;
      const right = this.parseAddSub(depth);
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseAddSub(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseMulDiv(depth);
    while (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMulDiv(depth);
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseMulDiv(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseUnary(depth);
    while (this.peek().type === 'OP' && (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')) {
      const op = this.consume().value;
      const right = this.parseUnary(depth);
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(depth: number): AstNode {
    this.checkDepth(depth);
    if (this.peek().type === 'OP' && this.peek().value === '-') {
      this.consume();
      return { kind: 'unary', op: '-', arg: this.parseUnary(depth + 1) };
    }
    if (this.peek().type === 'OP' && this.peek().value === '+') {
      this.consume();
      return this.parseUnary(depth + 1);
    }
    return this.parsePrimary(depth);
  }

  private parsePrimary(depth: number): AstNode {
    this.checkDepth(depth);
    const tok = this.peek();

    if (tok.type === 'NUMBER') {
      this.consume();
      return { kind: 'number', value: new Decimal(tok.value) };
    }

    if (tok.type === 'LPAREN') {
      this.consume();
      const inner = this.parseComparison(depth + 1);
      if (this.peek().type !== 'RPAREN') {
        throw new BadRequestException({ code: 'INVALID_FORMULA', message: `Missing closing parenthesis for "(" at position ${tok.pos}.` });
      }
      this.consume();
      return inner;
    }

    if (tok.type === 'IDENT') {
      this.consume();
      if (this.peek().type === 'LPAREN') {
        if (!ALLOWED_FUNCTIONS.has(tok.value)) {
          throw new BadRequestException({
            code: 'INVALID_FORMULA',
            message: `Function "${tok.value}" is not permitted. Allowed functions: ${Array.from(ALLOWED_FUNCTIONS).join(', ')}.`,
          });
        }
        this.consume(); // '('
        const args: AstNode[] = [];
        if (this.peek().type !== 'RPAREN') {
          args.push(this.parseComparison(depth + 1));
          while (this.peek().type === 'COMMA') {
            this.consume();
            args.push(this.parseComparison(depth + 1));
          }
        }
        if (this.peek().type !== 'RPAREN') {
          throw new BadRequestException({ code: 'INVALID_FORMULA', message: `Expected ")" closing function ${tok.value}.` });
        }
        this.consume();
        this.validateArity(tok.value, args.length);
        return { kind: 'call', fn: tok.value, args };
      }

      if (!this.allowedIdentifiers.has(tok.value)) {
        throw new BadRequestException({
          code: 'INVALID_FORMULA',
          message: `Unknown or unauthorized identifier "${tok.value}" in formula.`,
        });
      }
      this.referencedVariables.add(tok.value);
      return { kind: 'ident', name: tok.value };
    }

    throw new BadRequestException({
      code: 'INVALID_FORMULA',
      message: `Unexpected token "${tok.value || 'end of expression'}" at position ${tok.pos}.`,
    });
  }

  private validateArity(fn: string, count: number) {
    if ((fn === 'MIN' || fn === 'MAX') && count < 2) {
      throw new BadRequestException({ code: 'INVALID_FORMULA', message: `${fn}() requires at least 2 arguments.` });
    }
    if ((fn === 'FLOOR' || fn === 'CEIL') && count !== 1) {
      throw new BadRequestException({ code: 'INVALID_FORMULA', message: `${fn}() requires exactly 1 argument.` });
    }
    if (fn === 'ROUND' && (count < 1 || count > 2)) {
      throw new BadRequestException({ code: 'INVALID_FORMULA', message: 'ROUND() requires 1 or 2 arguments.' });
    }
    if ((fn === 'IF' || fn === 'CLAMP') && count !== 3) {
      throw new BadRequestException({ code: 'INVALID_FORMULA', message: `${fn}() requires exactly 3 arguments.` });
    }
  }
}

function evalAst(node: AstNode, env: Record<string, Dec>): Dec {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'ident':
      return env[node.name] ?? new Decimal(0);
    case 'unary':
      return evalAst(node.arg, env).negated();
    case 'binary': {
      const l = evalAst(node.left, env);
      const r = evalAst(node.right, env);
      switch (node.op) {
        case '+':
          return l.plus(r);
        case '-':
          return l.minus(r);
        case '*':
          return l.times(r);
        case '/':
          if (r.isZero()) {
            throw new BadRequestException({ code: 'FORMULA_DIV_BY_ZERO', message: 'Division by zero in payroll formula.' });
          }
          return l.dividedBy(r);
        case '%':
          if (r.isZero()) {
            throw new BadRequestException({ code: 'FORMULA_DIV_BY_ZERO', message: 'Modulo by zero in payroll formula.' });
          }
          return l.modulo(r);
        case '>':
          return new Decimal(l.greaterThan(r) ? 1 : 0);
        case '<':
          return new Decimal(l.lessThan(r) ? 1 : 0);
        case '>=':
          return new Decimal(l.greaterThanOrEqualTo(r) ? 1 : 0);
        case '<=':
          return new Decimal(l.lessThanOrEqualTo(r) ? 1 : 0);
        case '==':
          return new Decimal(l.equals(r) ? 1 : 0);
        case '!=':
          return new Decimal(!l.equals(r) ? 1 : 0);
        default:
          throw new BadRequestException({ code: 'INVALID_FORMULA', message: `Unsupported operator ${node.op}.` });
      }
    }
    case 'call': {
      if (node.fn === 'IF') {
        const cond = evalAst(node.args[0], env);
        return !cond.isZero() ? evalAst(node.args[1], env) : evalAst(node.args[2], env);
      }
      const vals = node.args.map((a) => evalAst(a, env));
      switch (node.fn) {
        case 'MIN':
          return Decimal.min(...vals);
        case 'MAX':
          return Decimal.max(...vals);
        case 'FLOOR':
          return vals[0].floor();
        case 'CEIL':
          return vals[0].ceil();
        case 'ROUND': {
          const dp = vals[1] ? Math.max(0, Math.min(6, Math.trunc(vals[1].toNumber()))) : 0;
          return vals[0].toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
        }
        case 'CLAMP':
          return Decimal.min(Decimal.max(vals[0], vals[1]), vals[2]);
        default:
          throw new BadRequestException({ code: 'INVALID_FORMULA', message: `Unsupported function ${node.fn}.` });
      }
    }
  }
}

export function validatePayrollFormula(
  expression: string,
  extraAllowedCodes: string[] = [],
): { valid: true; variables: string[]; ast: AstNode } {
  const allowed = new Set<string>(BASE_FORMULA_VARIABLES);
  for (const code of extraAllowedCodes) {
    const clean = code.trim().toUpperCase();
    if (clean) {
      allowed.add(clean);
      allowed.add(`COMP_${clean}`);
    }
  }
  const tokens = tokenizeFormula(expression);
  const parser = new FormulaParser(tokens, allowed);
  const ast = parser.parse();
  return { valid: true, variables: Array.from(parser.referencedVariables), ast };
}

export function evaluatePayrollFormula(
  expression: string,
  variables: Record<string, Prisma.Decimal.Value>,
  extraAllowedCodes: string[] = [],
): Dec {
  const extra = [...extraAllowedCodes, ...Object.keys(variables)];
  const { ast } = validatePayrollFormula(expression, extra);
  const env: Record<string, Dec> = {};
  for (const [k, v] of Object.entries(variables)) {
    env[k.toUpperCase()] = D(v);
  }
  return evalAst(ast, env);
}

export interface FormulaComponentNode {
  code: string;
  formulaExpression?: string | null;
}

/**
 * Topologically orders salary components by formula references and rejects circular dependencies.
 */
export function sortComponentsByFormulaDependencies<T extends FormulaComponentNode>(components: T[]): T[] {
  const codes = components.map((c) => c.code.toUpperCase());
  const codeSet = new Set(codes);
  const byCode = new Map<string, T>(components.map((c) => [c.code.toUpperCase(), c]));
  const deps = new Map<string, string[]>();

  for (const comp of components) {
    const selfCode = comp.code.toUpperCase();
    const list: string[] = [];
    if (comp.formulaExpression?.trim()) {
      const { variables } = validatePayrollFormula(comp.formulaExpression, codes);
      for (const v of variables) {
        const ref = v.startsWith('COMP_') ? v.slice(5) : v;
        if (ref === selfCode) {
          throw new BadRequestException({
            code: 'FORMULA_CYCLE_DETECTED',
            message: `Component ${selfCode} cannot reference itself in its formula.`,
          });
        }
        if (codeSet.has(ref) && !list.includes(ref)) {
          list.push(ref);
        }
      }
    }
    deps.set(selfCode, list);
  }

  const visited = new Map<string, 'visiting' | 'done'>();
  const ordered: T[] = [];

  const dfs = (code: string) => {
    const state = visited.get(code);
    if (state === 'done') return;
    if (state === 'visiting') {
      throw new BadRequestException({
        code: 'FORMULA_CYCLE_DETECTED',
        message: `Circular dependency detected in salary component formulas involving ${code}.`,
      });
    }
    visited.set(code, 'visiting');
    for (const dep of deps.get(code) || []) {
      dfs(dep);
    }
    visited.set(code, 'done');
    const item = byCode.get(code);
    if (item) ordered.push(item);
  };

  for (const code of codes) dfs(code);
  return ordered;
}

// ============================================================================
// Template Precedence Matcher
// ============================================================================

const TEMPLATE_SCOPE_RANK: Record<string, number> = {
  EMPLOYEE: 6,
  DESIGNATION: 5,
  JOB_GRADE: 4,
  DEPARTMENT: 3,
  EMPLOYMENT_TYPE: 2,
  WORKSPACE: 1,
};

export interface ScopedSalaryTemplateLike {
  id: string;
  scopeType: string;
  employeeId?: string | null;
  designationId?: string | null;
  jobGradeId?: string | null;
  departmentId?: string | null;
  employmentType?: string | null;
  priority: number;
  isActive: boolean;
}

export interface EmployeeMatchContext {
  id: string;
  designationId?: string | null;
  jobGradeId?: string | null;
  departmentId?: string | null;
  employmentType?: string | null;
}

export function matchSalaryTemplate<T extends ScopedSalaryTemplateLike>(
  templates: T[],
  employee: EmployeeMatchContext,
): T | null {
  const candidates = templates.filter((t) => {
    if (!t.isActive) return false;
    switch (t.scopeType) {
      case 'EMPLOYEE':
        return t.employeeId === employee.id;
      case 'DESIGNATION':
        return Boolean(employee.designationId && t.designationId === employee.designationId);
      case 'JOB_GRADE':
        return Boolean(employee.jobGradeId && t.jobGradeId === employee.jobGradeId);
      case 'DEPARTMENT':
        return Boolean(employee.departmentId && t.departmentId === employee.departmentId);
      case 'EMPLOYMENT_TYPE':
        return Boolean(employee.employmentType && t.employmentType === employee.employmentType);
      case 'WORKSPACE':
        return true;
      default:
        return false;
    }
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const rankDiff = (TEMPLATE_SCOPE_RANK[b.scopeType] || 0) - (TEMPLATE_SCOPE_RANK[a.scopeType] || 0);
    if (rankDiff !== 0) return rankDiff;
    return a.priority - b.priority;
  });
  return candidates[0];
}

// ============================================================================
// Configurable Statutory Rule Engine (Indian PF, ESI, PT, TDS & Generic)
// ============================================================================

export interface EmployeeStatutoryConfig {
  pfApplicable?: boolean;
  pfRestrictToCeiling?: boolean;
  vpfRatePct?: number;
  esiApplicable?: boolean;
  ptApplicable?: boolean;
  ptStateOverride?: string | null;
  tdsApplicable?: boolean;
  taxRegime?: 'NEW' | 'OLD' | 'CUSTOM';
  declared80C?: number;
  declaredHraAnnualRent?: number;
  isMetroCity?: boolean;
  otherTaxExemptions?: number;
}

export interface PfRuleConfig {
  employeeRatePct: number;
  employerEpfRatePct: number;
  employerEpsRatePct: number;
  edliRatePct?: number;
  adminChargeRatePct?: number;
  wageCeiling: number;
  restrictToCeilingDefault?: boolean;
  roundingMode?: RoundingModeKey;
}

export interface EsiRuleConfig {
  grossCeiling: number;
  employeeRatePct: number;
  employerRatePct: number;
  roundingMode?: RoundingModeKey;
}

export interface PtSlab {
  minGross: number;
  maxGross: number | null;
  taxAmount: number;
  monthOverrides?: Record<string, number>; // e.g., { "2": 300 } for Feb in MH
}

export interface PtRuleConfig {
  stateSlabs: Record<string, PtSlab[]>;
  defaultState?: string;
}

export interface TdsSlab {
  upTo: number | null;
  ratePct: number;
}

export interface TdsRegimeConfig {
  standardDeduction: number;
  slabs: TdsSlab[];
  rebateMaxTaxableIncome?: number;
  rebateMaxAmount?: number;
  cessRatePct: number;
  allow80C?: boolean;
  max80C?: number;
  allowHraExemption?: boolean;
  surchargeSlabs?: Array<{ above: number; ratePct: number }>;
}

export interface TdsRuleConfig {
  fiscalYearStartMonth?: number;
  regimes: Record<string, TdsRegimeConfig>;
}

export function calculatePf(
  pfEligibleWage: Prisma.Decimal.Value,
  rule: PfRuleConfig | null | undefined,
  emp: EmployeeStatutoryConfig,
): {
  applicable: boolean;
  pfWageUsed: Dec;
  employeePf: Dec;
  vpfEmployee: Dec;
  employerEpf: Dec;
  employerEps: Dec;
  employerAdminEdli: Dec;
  employerTotal: Dec;
} {
  const zero = new Decimal(0);
  if (!rule || emp.pfApplicable === false) {
    return {
      applicable: false,
      pfWageUsed: zero,
      employeePf: zero,
      vpfEmployee: zero,
      employerEpf: zero,
      employerEps: zero,
      employerAdminEdli: zero,
      employerTotal: zero,
    };
  }
  const wage = Decimal.max(D(pfEligibleWage), zero);
  const ceiling = D(rule.wageCeiling);
  const restrict = emp.pfRestrictToCeiling ?? rule.restrictToCeilingDefault ?? true;
  const baseWage = restrict && ceiling.greaterThan(0) ? Decimal.min(wage, ceiling) : wage;
  const round = rule.roundingMode || 'NEAREST_UNIT';

  const empPf = roundMoney(baseWage.times(D(rule.employeeRatePct)).dividedBy(100), round);
  const vpfPct = D(emp.vpfRatePct || 0);
  const vpf = vpfPct.greaterThan(0) ? roundMoney(wage.times(vpfPct).dividedBy(100), round) : zero;
  const epsWage = ceiling.greaterThan(0) ? Decimal.min(baseWage, ceiling) : baseWage;
  const employerEps = roundMoney(epsWage.times(D(rule.employerEpsRatePct)).dividedBy(100), round);
  const totalEmployerStatutory = roundMoney(
    baseWage.times(D(rule.employerEpfRatePct).plus(D(rule.employerEpsRatePct))).dividedBy(100),
    round,
  );
  const employerEpf = Decimal.max(totalEmployerStatutory.minus(employerEps), zero);
  const adminPct = D(rule.edliRatePct || 0).plus(D(rule.adminChargeRatePct || 0));
  const employerAdminEdli = adminPct.greaterThan(0) ? roundMoney(baseWage.times(adminPct).dividedBy(100), round) : zero;
  const employerTotal = employerEpf.plus(employerEps).plus(employerAdminEdli);

  return {
    applicable: true,
    pfWageUsed: baseWage,
    employeePf: empPf.plus(vpf),
    vpfEmployee: vpf,
    employerEpf,
    employerEps,
    employerAdminEdli,
    employerTotal,
  };
}

export function calculateEsi(
  esiGross: Prisma.Decimal.Value,
  rule: EsiRuleConfig | null | undefined,
  emp: EmployeeStatutoryConfig,
): { applicable: boolean; employeeEsi: Dec; employerEsi: Dec } {
  const zero = new Decimal(0);
  if (!rule || emp.esiApplicable === false) {
    return { applicable: false, employeeEsi: zero, employerEsi: zero };
  }
  const gross = D(esiGross);
  const ceiling = D(rule.grossCeiling);
  if (gross.lessThanOrEqualTo(0) || (ceiling.greaterThan(0) && gross.greaterThan(ceiling))) {
    return { applicable: false, employeeEsi: zero, employerEsi: zero };
  }
  const round = rule.roundingMode || 'CEIL_UNIT';
  return {
    applicable: true,
    employeeEsi: roundMoney(gross.times(D(rule.employeeRatePct)).dividedBy(100), round),
    employerEsi: roundMoney(gross.times(D(rule.employerRatePct)).dividedBy(100), round),
  };
}

export function calculatePt(
  ptGross: Prisma.Decimal.Value,
  calendarMonth: number,
  stateCode: string | null | undefined,
  rule: PtRuleConfig | null | undefined,
  emp: EmployeeStatutoryConfig,
): { applicable: boolean; stateUsed: string | null; ptAmount: Dec } {
  const zero = new Decimal(0);
  if (!rule || emp.ptApplicable === false) {
    return { applicable: false, stateUsed: null, ptAmount: zero };
  }
  const gross = D(ptGross);
  if (gross.lessThanOrEqualTo(0)) {
    return { applicable: false, stateUsed: null, ptAmount: zero };
  }
  const rawState = (emp.ptStateOverride || stateCode || rule.defaultState || '').trim().toUpperCase();
  const slabs = (rawState && rule.stateSlabs?.[rawState]) || rule.stateSlabs?.DEFAULT || null;
  if (!slabs || slabs.length === 0) {
    return { applicable: false, stateUsed: rawState || null, ptAmount: zero };
  }

  for (const slab of slabs) {
    const minOk = gross.greaterThanOrEqualTo(D(slab.minGross));
    const maxOk = slab.maxGross === null || slab.maxGross === undefined || gross.lessThanOrEqualTo(D(slab.maxGross));
    if (minOk && maxOk) {
      const monthKey = String(calendarMonth);
      const amt = slab.monthOverrides && slab.monthOverrides[monthKey] !== undefined
        ? D(slab.monthOverrides[monthKey])
        : D(slab.taxAmount);
      return {
        applicable: amt.greaterThan(0),
        stateUsed: rawState || 'DEFAULT',
        ptAmount: roundMoney(amt, 'TWO_DECIMALS'),
      };
    }
  }
  return { applicable: false, stateUsed: rawState || null, ptAmount: zero };
}

export function remainingMonthsInFiscalYear(calendarMonth: number, fiscalYearStartMonth = 4): number {
  const offset = (calendarMonth - fiscalYearStartMonth + 12) % 12;
  return Math.max(1, 12 - offset);
}

export function calculateTds(params: {
  monthlyTaxableIncome: Prisma.Decimal.Value;
  monthlyBasic: Prisma.Decimal.Value;
  monthlyHraReceived: Prisma.Decimal.Value;
  ytdTaxableIncomeBeforePeriod: Prisma.Decimal.Value;
  ytdTdsDeductedBeforePeriod: Prisma.Decimal.Value;
  calendarMonth: number;
  rule: TdsRuleConfig | null | undefined;
  emp: EmployeeStatutoryConfig;
}): {
  applicable: boolean;
  regime: string;
  projectedAnnualTaxable: Dec;
  annualTaxPayable: Dec;
  monthlyTds: Dec;
} {
  const zero = new Decimal(0);
  const regimeKey = (params.emp.taxRegime || 'NEW').toUpperCase();
  if (!params.rule || params.emp.tdsApplicable === false) {
    return { applicable: false, regime: regimeKey, projectedAnnualTaxable: zero, annualTaxPayable: zero, monthlyTds: zero };
  }
  const regime = params.rule.regimes?.[regimeKey];
  if (!regime) {
    return { applicable: false, regime: regimeKey, projectedAnnualTaxable: zero, annualTaxPayable: zero, monthlyTds: zero };
  }

  const fyStart = params.rule.fiscalYearStartMonth || 4;
  const remaining = remainingMonthsInFiscalYear(params.calendarMonth, fyStart);
  const projectedAnnualGross = D(params.ytdTaxableIncomeBeforePeriod).plus(D(params.monthlyTaxableIncome).times(remaining));

  let exemptions = D(regime.standardDeduction || 0);
  if (regime.allow80C && params.emp.declared80C) {
    const cap = regime.max80C !== undefined ? D(regime.max80C) : D(params.emp.declared80C);
    exemptions = exemptions.plus(Decimal.min(D(params.emp.declared80C), cap));
  }
  if (regime.allowHraExemption && params.emp.declaredHraAnnualRent && D(params.monthlyHraReceived).greaterThan(0)) {
    const annualBasic = D(params.monthlyBasic).times(12);
    const annualHra = D(params.monthlyHraReceived).times(12);
    const rentExcess = Decimal.max(D(params.emp.declaredHraAnnualRent).minus(annualBasic.times('0.10')), zero);
    const metroCap = annualBasic.times(params.emp.isMetroCity ? '0.50' : '0.40');
    exemptions = exemptions.plus(Decimal.min(annualHra, rentExcess, metroCap));
  }
  if (params.emp.otherTaxExemptions) {
    exemptions = exemptions.plus(D(params.emp.otherTaxExemptions));
  }

  const taxable = Decimal.max(projectedAnnualGross.minus(exemptions), zero);

  let baseTax = zero;
  let prevCap = zero;
  for (const slab of regime.slabs || []) {
    const upper = slab.upTo === null || slab.upTo === undefined ? null : D(slab.upTo);
    const slice = upper === null
      ? Decimal.max(taxable.minus(prevCap), zero)
      : Decimal.max(Decimal.min(taxable, upper).minus(prevCap), zero);
    if (slice.greaterThan(0)) {
      baseTax = baseTax.plus(slice.times(D(slab.ratePct)).dividedBy(100));
    }
    if (upper !== null) prevCap = upper;
  }

  if (
    regime.rebateMaxTaxableIncome !== undefined &&
    regime.rebateMaxAmount !== undefined &&
    taxable.lessThanOrEqualTo(D(regime.rebateMaxTaxableIncome))
  ) {
    baseTax = Decimal.max(baseTax.minus(D(regime.rebateMaxAmount)), zero);
  }

  let surcharge = zero;
  if (regime.surchargeSlabs && regime.surchargeSlabs.length > 0 && baseTax.greaterThan(0)) {
    let surchargeRate = zero;
    for (const s of regime.surchargeSlabs) {
      if (taxable.greaterThan(D(s.above))) {
        surchargeRate = D(s.ratePct);
      }
    }
    if (surchargeRate.greaterThan(0)) {
      surcharge = baseTax.times(surchargeRate).dividedBy(100);
    }
  }

  const taxWithSurcharge = baseTax.plus(surcharge);
  const cess = taxWithSurcharge.times(D(regime.cessRatePct || 0)).dividedBy(100);
  const annualTax = roundMoney(taxWithSurcharge.plus(cess), 'NEAREST_UNIT');
  const remainingTax = Decimal.max(annualTax.minus(D(params.ytdTdsDeductedBeforePeriod)), zero);
  const monthlyTds = roundMoney(remainingTax.dividedBy(remaining), 'NEAREST_UNIT');

  return {
    applicable: true,
    regime: regimeKey,
    projectedAnnualTaxable: roundMoney(taxable, 'TWO_DECIMALS'),
    annualTaxPayable: annualTax,
    monthlyTds,
  };
}

// ============================================================================
// Payroll Item Calculation & Reconciliation Engine
// ============================================================================

export interface CompensationComponentSpec {
  code: string;
  name: string;
  componentType: 'EARNING' | 'DEDUCTION' | 'EMPLOYER_CONTRIBUTION' | 'REIMBURSEMENT' | 'BENEFIT';
  subCategory: string;
  payNature: 'FIXED' | 'VARIABLE';
  calcMethod: string;
  value: Prisma.Decimal.Value;
  formulaExpression?: string | null;
  isTaxable: boolean;
  isPfWageEligible: boolean;
  isEsiWageEligible: boolean;
  isPtWageEligible: boolean;
  isProratedOnLop: boolean;
  includeInCtc: boolean;
  includeInGross: boolean;
  includeInNet: boolean;
  showOnPayslip: boolean;
}

export interface PayrollItemCalculationInput {
  wageType: WageTypeKey;
  annualCtc: Prisma.Decimal.Value;
  monthlyGrossTarget: Prisma.Decimal.Value;
  hourlyRate?: Prisma.Decimal.Value | null;
  dailyRate?: Prisma.Decimal.Value | null;
  overtimeHourlyMultiplier?: Prisma.Decimal.Value;
  weekendOvertimeMultiplier?: Prisma.Decimal.Value;
  holidayOvertimeMultiplier?: Prisma.Decimal.Value;
  nightOvertimeMultiplier?: Prisma.Decimal.Value;
  lopDayBasis: LopDayBasisKey;
  roundingMode: RoundingModeKey;
  calendarDays: Prisma.Decimal.Value;
  workingDays: Prisma.Decimal.Value;
  payableDays: Prisma.Decimal.Value;
  lopDays: Prisma.Decimal.Value;
  paidHours?: Prisma.Decimal.Value;
  overtimeHours?: Prisma.Decimal.Value;
  weekdayOvertimeHours?: Prisma.Decimal.Value;
  weekendOvertimeHours?: Prisma.Decimal.Value;
  holidayOvertimeHours?: Prisma.Decimal.Value;
  nightOvertimeHours?: Prisma.Decimal.Value;
  shiftAllowanceAmount?: Prisma.Decimal.Value;
  nightAllowanceAmount?: Prisma.Decimal.Value;
  weekendAllowanceAmount?: Prisma.Decimal.Value;
  holidayAllowanceAmount?: Prisma.Decimal.Value;
  fieldAllowanceAmount?: Prisma.Decimal.Value;
  allowanceExplanations?: Array<{ code: string; label: string; amount: number; reason: string; units: number; rate: number }>;
  standardDailyHours?: Prisma.Decimal.Value;
  tenureMonths?: number;
  components: CompensationComponentSpec[];
  incentiveAmount?: Prisma.Decimal.Value;
  bonusAmount?: Prisma.Decimal.Value;
  adhocEarnings?: Prisma.Decimal.Value;
  adhocDeductions?: Prisma.Decimal.Value;
  reimbursements?: Prisma.Decimal.Value;
  arrearsAmount?: Prisma.Decimal.Value;
  leaveEncashmentAmount?: Prisma.Decimal.Value;
  loanRecovery?: Prisma.Decimal.Value;
  benefitEmployerCost?: Prisma.Decimal.Value;
  benefitEmployeeDeduction?: Prisma.Decimal.Value;
  adjustments?: Array<{
    adjustmentType: string;
    label: string;
    amount: Prisma.Decimal.Value;
    isTaxable: boolean;
  }>;
  statutoryEnabled: boolean;
  calendarMonth: number;
  branchState?: string | null;
  empStatutory: EmployeeStatutoryConfig;
  pfRule?: PfRuleConfig | null;
  esiRule?: EsiRuleConfig | null;
  ptRule?: PtRuleConfig | null;
  tdsRule?: TdsRuleConfig | null;
  ytdTaxableBeforePeriod?: Prisma.Decimal.Value;
  ytdTdsBeforePeriod?: Prisma.Decimal.Value;
}

export interface CalculatedLineItem {
  code: string;
  name: string;
  componentType: string;
  subCategory: string;
  fullAmount: string;
  amount: string;
  isTaxable: boolean;
  showOnPayslip: boolean;
}

export interface PayrollItemCalculationResult {
  basicPay: Dec;
  grossPay: Dec;
  totalEarnings: Dec;
  pfEmployee: Dec;
  pfEmployer: Dec;
  esiEmployee: Dec;
  esiEmployer: Dec;
  ptDeduction: Dec;
  tdsDeduction: Dec;
  otherDeductions: Dec;
  loanRecovery: Dec;
  reimbursements: Dec;
  arrearsAmount: Dec;
  leaveEncashmentAmount: Dec;
  totalDeductions: Dec;
  employerContributions: Dec;
  netPay: Dec;
  ctcForPeriod: Dec;
  overtimePay: Dec;
  earningsLines: CalculatedLineItem[];
  deductionLines: CalculatedLineItem[];
  employerLines: CalculatedLineItem[];
  reimbursementLines: CalculatedLineItem[];
  taxSummary: {
    regime: string;
    projectedAnnualTaxable: string;
    annualTaxPayable: string;
    monthlyTds: string;
  };
  reconciliationDiff: Dec; // Must always be 0.00
}

export function calculatePayrollItem(input: PayrollItemCalculationInput): PayrollItemCalculationResult {
  const zero = new Decimal(0);
  const annualCtc = D(input.annualCtc);
  const monthlyCtc = annualCtc.dividedBy(12);
  const monthlyGrossTarget = D(input.monthlyGrossTarget);
  const calendarDays = Decimal.max(D(input.calendarDays), new Decimal(1));
  const workingDays = Decimal.max(D(input.workingDays), new Decimal(1));
  const basisDays =
    input.lopDayBasis === 'WORKING_DAYS'
      ? workingDays
      : input.lopDayBasis === 'FIXED_30_DAYS'
        ? new Decimal(30)
        : calendarDays;
  const payableDays = Decimal.max(D(input.payableDays), zero);
  const lopDays = Decimal.max(D(input.lopDays), zero);
  const prorationRatio =
    input.wageType === 'MONTHLY'
      ? Decimal.min(payableDays.dividedBy(basisDays), new Decimal(1))
      : new Decimal(1);
  const paidHours = Decimal.max(D(input.paidHours || 0), zero);
  const overtimeHours = Decimal.max(D(input.overtimeHours || 0), zero);
  const standardDailyHours = Decimal.max(D(input.standardDailyHours || 8), new Decimal(1));

  const effectiveDailyRate = input.dailyRate
    ? D(input.dailyRate)
    : monthlyGrossTarget.dividedBy(basisDays);
  const effectiveHourlyRate = input.hourlyRate
    ? D(input.hourlyRate)
    : effectiveDailyRate.dividedBy(standardDailyHours);

  const effectiveComponents: CompensationComponentSpec[] = [...input.components];
  const hasAnyEarning = effectiveComponents.some((c) => c.componentType === 'EARNING');
  if (!hasAnyEarning && input.wageType === 'HOURLY' && effectiveHourlyRate.greaterThan(0)) {
    effectiveComponents.push({
      code: 'BASIC',
      name: 'Hourly Wages',
      componentType: 'EARNING',
      subCategory: 'BASIC',
      payNature: 'FIXED',
      calcMethod: 'HOURLY_RATE',
      value: effectiveHourlyRate,
      isTaxable: true,
      isPfWageEligible: true,
      isEsiWageEligible: true,
      isPtWageEligible: true,
      isProratedOnLop: false,
      includeInCtc: true,
      includeInGross: true,
      includeInNet: true,
      showOnPayslip: true,
    });
  } else if (!hasAnyEarning && input.wageType === 'DAILY' && effectiveDailyRate.greaterThan(0)) {
    effectiveComponents.push({
      code: 'BASIC',
      name: 'Daily Wages',
      componentType: 'EARNING',
      subCategory: 'BASIC',
      payNature: 'FIXED',
      calcMethod: 'DAILY_RATE',
      value: effectiveDailyRate,
      isTaxable: true,
      isPfWageEligible: true,
      isEsiWageEligible: true,
      isPtWageEligible: true,
      isProratedOnLop: false,
      includeInCtc: true,
      includeInGross: true,
      includeInNet: true,
      showOnPayslip: true,
    });
  }

  const ordered = sortComponentsByFormulaDependencies(effectiveComponents);
  const computedFull: Record<string, Dec> = {};
  const computedActual: Record<string, Dec> = {};

  const earningsLines: CalculatedLineItem[] = [];
  const deductionLines: CalculatedLineItem[] = [];
  const employerLines: CalculatedLineItem[] = [];
  const reimbursementLines: CalculatedLineItem[] = [];

  let basicPay = zero;
  let hraPay = zero;
  let grossPay = zero;
  let pfEligibleWage = zero;
  let esiEligibleWage = zero;
  let ptEligibleWage = zero;
  let taxableEarnings = zero;
  let otherDeductions = zero;
  let customEmployerContributions = zero;

  for (const comp of ordered) {
    if (comp.calcMethod === 'STATUTORY_RULE') continue; // computed after gross via verified statutory rules
    const code = comp.code.toUpperCase();
    const env: Record<string, Dec> = {
      CTC: monthlyCtc,
      ANNUAL_CTC: annualCtc,
      MONTHLY_CTC: monthlyCtc,
      GROSS: monthlyGrossTarget,
      BASIC: computedFull.BASIC ?? zero,
      PAYABLE_DAYS: payableDays,
      CALENDAR_DAYS: calendarDays,
      WORKING_DAYS: workingDays,
      LOP_DAYS: lopDays,
      PAID_HOURS: paidHours,
      OVERTIME_HOURS: overtimeHours,
      HOURLY_RATE: effectiveHourlyRate,
      DAILY_RATE: effectiveDailyRate,
      TENURE_MONTHS: D(input.tenureMonths || 0),
    };
    for (const [k, v] of Object.entries(computedFull)) {
      env[k] = v;
      env[`COMP_${k}`] = v;
    }

    let fullAmt = zero;
    const val = D(comp.value);
    switch (comp.calcMethod) {
      case 'FLAT_AMOUNT':
        fullAmt = val;
        break;
      case 'PERCENT_OF_CTC':
        fullAmt = monthlyCtc.times(val).dividedBy(100);
        break;
      case 'PERCENT_OF_BASIC':
        fullAmt = (computedFull.BASIC ?? zero).times(val).dividedBy(100);
        break;
      case 'PERCENT_OF_GROSS':
        fullAmt = monthlyGrossTarget.times(val).dividedBy(100);
        break;
      case 'HOURLY_RATE':
        fullAmt = (val.greaterThan(0) ? val : effectiveHourlyRate).times(paidHours);
        break;
      case 'DAILY_RATE':
        fullAmt = (val.greaterThan(0) ? val : effectiveDailyRate).times(payableDays);
        break;
      case 'FORMULA':
        fullAmt = comp.formulaExpression ? evaluatePayrollFormula(comp.formulaExpression, env) : val;
        break;
      default:
        fullAmt = val;
        break;
    }

    fullAmt = roundMoney(Decimal.max(fullAmt, zero), input.roundingMode);
    let actualAmt = fullAmt;
    if (input.wageType === 'MONTHLY' && comp.isProratedOnLop) {
      actualAmt = roundMoney(fullAmt.times(prorationRatio), input.roundingMode);
    } else if (input.wageType === 'HOURLY' && comp.calcMethod !== 'HOURLY_RATE' && comp.isProratedOnLop) {
      const expectedHours = basisDays.times(standardDailyHours);
      const ratio = expectedHours.greaterThan(0) ? Decimal.min(paidHours.dividedBy(expectedHours), new Decimal(1)) : zero;
      actualAmt = roundMoney(fullAmt.times(ratio), input.roundingMode);
    } else if (input.wageType === 'DAILY' && comp.calcMethod !== 'DAILY_RATE' && comp.isProratedOnLop) {
      actualAmt = roundMoney(fullAmt.times(Decimal.min(payableDays.dividedBy(basisDays), new Decimal(1))), input.roundingMode);
    }

    computedFull[code] = fullAmt;
    computedActual[code] = actualAmt;

    const line: CalculatedLineItem = {
      code,
      name: comp.name,
      componentType: comp.componentType,
      subCategory: comp.subCategory,
      fullAmount: toMoneyString(fullAmt),
      amount: toMoneyString(actualAmt),
      isTaxable: comp.isTaxable,
      showOnPayslip: comp.showOnPayslip,
    };

    if (comp.componentType === 'EARNING') {
      earningsLines.push(line);
      if (comp.subCategory === 'BASIC' || code === 'BASIC') basicPay = basicPay.plus(actualAmt);
      if (comp.subCategory === 'HRA' || code === 'HRA') hraPay = hraPay.plus(actualAmt);
      if (comp.includeInGross) grossPay = grossPay.plus(actualAmt);
      if (comp.isPfWageEligible) pfEligibleWage = pfEligibleWage.plus(actualAmt);
      if (comp.isEsiWageEligible) esiEligibleWage = esiEligibleWage.plus(actualAmt);
      if (comp.isPtWageEligible) ptEligibleWage = ptEligibleWage.plus(actualAmt);
      if (comp.isTaxable) taxableEarnings = taxableEarnings.plus(actualAmt);
    } else if (comp.componentType === 'DEDUCTION') {
      deductionLines.push(line);
      otherDeductions = otherDeductions.plus(actualAmt);
    } else if (comp.componentType === 'EMPLOYER_CONTRIBUTION' || comp.componentType === 'BENEFIT') {
      employerLines.push(line);
      customEmployerContributions = customEmployerContributions.plus(actualAmt);
    } else if (comp.componentType === 'REIMBURSEMENT') {
      reimbursementLines.push(line);
    }
  }

  // Overtime pay (categorized or fallback unified multiplier)
  const otMultiplier = D(input.overtimeHourlyMultiplier ?? 1.5);
  const wdOtHrs = Decimal.max(D(input.weekdayOvertimeHours || 0), zero);
  const wkOtHrs = Decimal.max(D(input.weekendOvertimeHours || 0), zero);
  const holOtHrs = Decimal.max(D(input.holidayOvertimeHours || 0), zero);
  const ngOtHrs = Decimal.max(D(input.nightOvertimeHours || 0), zero);
  const hasCategorizedOt = wdOtHrs.plus(wkOtHrs).plus(holOtHrs).plus(ngOtHrs).greaterThan(0);

  let overtimePay = zero;
  const otSubLines: Array<{ code: string; name: string; amt: Dec }> = [];
  if (hasCategorizedOt) {
    const wdPay = wdOtHrs.greaterThan(0)
      ? roundMoney(wdOtHrs.times(effectiveHourlyRate).times(otMultiplier), input.roundingMode)
      : zero;
    const wkPay = wkOtHrs.greaterThan(0)
      ? roundMoney(wkOtHrs.times(effectiveHourlyRate).times(D(input.weekendOvertimeMultiplier ?? 2.0)), input.roundingMode)
      : zero;
    const holPay = holOtHrs.greaterThan(0)
      ? roundMoney(holOtHrs.times(effectiveHourlyRate).times(D(input.holidayOvertimeMultiplier ?? 2.5)), input.roundingMode)
      : zero;
    const ngPay = ngOtHrs.greaterThan(0)
      ? roundMoney(ngOtHrs.times(effectiveHourlyRate).times(D(input.nightOvertimeMultiplier ?? 1.75)), input.roundingMode)
      : zero;
    if (wdPay.greaterThan(0)) otSubLines.push({ code: 'OVERTIME_WEEKDAY', name: `Overtime Pay (Weekday ×${toMoneyString(otMultiplier)})`, amt: wdPay });
    if (wkPay.greaterThan(0)) otSubLines.push({ code: 'OVERTIME_WEEKEND', name: `Overtime Pay (Weekend ×${toMoneyString(D(input.weekendOvertimeMultiplier ?? 2.0))})`, amt: wkPay });
    if (holPay.greaterThan(0)) otSubLines.push({ code: 'OVERTIME_HOLIDAY', name: `Overtime Pay (Holiday ×${toMoneyString(D(input.holidayOvertimeMultiplier ?? 2.5))})`, amt: holPay });
    if (ngPay.greaterThan(0)) otSubLines.push({ code: 'OVERTIME_NIGHT', name: `Overtime Pay (Night ×${toMoneyString(D(input.nightOvertimeMultiplier ?? 1.75))})`, amt: ngPay });
    overtimePay = wdPay.plus(wkPay).plus(holPay).plus(ngPay);
  } else if (overtimeHours.greaterThan(0)) {
    overtimePay = roundMoney(overtimeHours.times(effectiveHourlyRate).times(otMultiplier), input.roundingMode);
    if (overtimePay.greaterThan(0)) {
      otSubLines.push({ code: 'OVERTIME', name: 'Overtime Pay', amt: overtimePay });
    }
  }

  for (const otLine of otSubLines) {
    earningsLines.push({
      code: otLine.code,
      name: otLine.name,
      componentType: 'EARNING',
      subCategory: 'OVERTIME',
      fullAmount: toMoneyString(otLine.amt),
      amount: toMoneyString(otLine.amt),
      isTaxable: true,
      showOnPayslip: true,
    });
    grossPay = grossPay.plus(otLine.amt);
    esiEligibleWage = esiEligibleWage.plus(otLine.amt);
    ptEligibleWage = ptEligibleWage.plus(otLine.amt);
    taxableEarnings = taxableEarnings.plus(otLine.amt);
  }

  // Variable / adhoc inputs & specialized attendance-derived allowances
  const addEarningLine = (code: string, name: string, subCategory: string, amt: Dec, taxable = true) => {
    if (amt.lessThanOrEqualTo(0)) return;
    earningsLines.push({
      code,
      name,
      componentType: 'EARNING',
      subCategory,
      fullAmount: toMoneyString(amt),
      amount: toMoneyString(amt),
      isTaxable: taxable,
      showOnPayslip: true,
    });
    grossPay = grossPay.plus(amt);
    ptEligibleWage = ptEligibleWage.plus(amt);
    if (taxable) taxableEarnings = taxableEarnings.plus(amt);
  };

  addEarningLine('SHIFT_ALLOWANCE', 'Shift Allowance', 'ALLOWANCE', roundMoney(D(input.shiftAllowanceAmount || 0), input.roundingMode));
  addEarningLine('NIGHT_ALLOWANCE', 'Night Duty Allowance', 'ALLOWANCE', roundMoney(D(input.nightAllowanceAmount || 0), input.roundingMode));
  addEarningLine('WEEKEND_ALLOWANCE', 'Weekend Duty Allowance', 'ALLOWANCE', roundMoney(D(input.weekendAllowanceAmount || 0), input.roundingMode));
  addEarningLine('HOLIDAY_ALLOWANCE', 'Holiday Duty Allowance', 'ALLOWANCE', roundMoney(D(input.holidayAllowanceAmount || 0), input.roundingMode));
  addEarningLine('FIELD_ALLOWANCE', 'Field / On-Duty Allowance', 'ALLOWANCE', roundMoney(D(input.fieldAllowanceAmount || 0), input.roundingMode));

  addEarningLine('INCENTIVE', 'Performance Incentive', 'INCENTIVE', roundMoney(D(input.incentiveAmount || 0), input.roundingMode));
  addEarningLine('BONUS', 'Bonus', 'BONUS', roundMoney(D(input.bonusAmount || 0), input.roundingMode));
  addEarningLine('ADHOC_EARNING', 'Ad-hoc Earning', 'OTHER', roundMoney(D(input.adhocEarnings || 0), input.roundingMode));

  const arrearsAmount = roundMoney(D(input.arrearsAmount || 0), input.roundingMode);
  if (arrearsAmount.greaterThan(0)) {
    earningsLines.push({
      code: 'ARREARS',
      name: 'Salary Revision Arrears',
      componentType: 'EARNING',
      subCategory: 'ARREAR',
      fullAmount: toMoneyString(arrearsAmount),
      amount: toMoneyString(arrearsAmount),
      isTaxable: true,
      showOnPayslip: true,
    });
    taxableEarnings = taxableEarnings.plus(arrearsAmount);
  }

  const leaveEncashmentAmount = roundMoney(D(input.leaveEncashmentAmount || 0), input.roundingMode);
  if (leaveEncashmentAmount.greaterThan(0)) {
    earningsLines.push({
      code: 'LEAVE_ENCASHMENT',
      name: 'Leave Encashment',
      componentType: 'EARNING',
      subCategory: 'ENCASHMENT',
      fullAmount: toMoneyString(leaveEncashmentAmount),
      amount: toMoneyString(leaveEncashmentAmount),
      isTaxable: true,
      showOnPayslip: true,
    });
    taxableEarnings = taxableEarnings.plus(leaveEncashmentAmount);
  }

  // Ad-hoc deductions & benefit deductions
  const adhocDeductions = roundMoney(D(input.adhocDeductions || 0), input.roundingMode);
  if (adhocDeductions.greaterThan(0)) {
    deductionLines.push({
      code: 'ADHOC_DEDUCTION',
      name: 'Ad-hoc Deduction',
      componentType: 'DEDUCTION',
      subCategory: 'OTHER',
      fullAmount: toMoneyString(adhocDeductions),
      amount: toMoneyString(adhocDeductions),
      isTaxable: false,
      showOnPayslip: true,
    });
    otherDeductions = otherDeductions.plus(adhocDeductions);
  }

  const benefitEmpDed = roundMoney(D(input.benefitEmployeeDeduction || 0), input.roundingMode);
  if (benefitEmpDed.greaterThan(0)) {
    deductionLines.push({
      code: 'BENEFIT_DEDUCTION',
      name: 'Benefits & Insurance Contribution',
      componentType: 'DEDUCTION',
      subCategory: 'BENEFIT',
      fullAmount: toMoneyString(benefitEmpDed),
      amount: toMoneyString(benefitEmpDed),
      isTaxable: false,
      showOnPayslip: true,
    });
    otherDeductions = otherDeductions.plus(benefitEmpDed);
  }

  const benefitEmployerCost = roundMoney(D(input.benefitEmployerCost || 0), input.roundingMode);
  if (benefitEmployerCost.greaterThan(0)) {
    employerLines.push({
      code: 'BENEFIT_EMPLOYER',
      name: 'Employer Benefits & Insurance',
      componentType: 'BENEFIT',
      subCategory: 'BENEFIT',
      fullAmount: toMoneyString(benefitEmployerCost),
      amount: toMoneyString(benefitEmployerCost),
      isTaxable: false,
      showOnPayslip: true,
    });
  }

  // Reimbursements (non-taxable approved claims + reimbursement components)
  let reimbursements = roundMoney(D(input.reimbursements || 0), input.roundingMode);
  for (const rl of reimbursementLines) {
    reimbursements = reimbursements.plus(D(rl.amount));
  }
  if (D(input.reimbursements || 0).greaterThan(0)) {
    reimbursementLines.push({
      code: 'EXPENSE_REIMBURSEMENT',
      name: 'Approved Expense Reimbursements',
      componentType: 'REIMBURSEMENT',
      subCategory: 'OTHER',
      fullAmount: toMoneyString(D(input.reimbursements || 0)),
      amount: toMoneyString(D(input.reimbursements || 0)),
      isTaxable: false,
      showOnPayslip: true,
    });
  }

  // Employee-level adjustments with mandatory reasons
  let taxOverrideAmount: Dec | null = null;
  for (const adj of input.adjustments || []) {
    const amt = roundMoney(D(adj.amount), input.roundingMode);
    if (adj.adjustmentType === 'EARNING' || adj.adjustmentType === 'NOTICE_PAY' || adj.adjustmentType === 'SEVERANCE') {
      if (amt.greaterThanOrEqualTo(0)) {
        addEarningLine(`ADJ_${adj.adjustmentType}`, adj.label, adj.adjustmentType, amt, adj.isTaxable);
      } else {
        const ded = amt.abs();
        deductionLines.push({
          code: `ADJ_${adj.adjustmentType}`,
          name: adj.label,
          componentType: 'DEDUCTION',
          subCategory: adj.adjustmentType,
          fullAmount: toMoneyString(ded),
          amount: toMoneyString(ded),
          isTaxable: false,
          showOnPayslip: true,
        });
        otherDeductions = otherDeductions.plus(ded);
      }
    } else if (adj.adjustmentType === 'DEDUCTION') {
      const ded = amt.abs();
      deductionLines.push({
        code: 'ADJ_DEDUCTION',
        name: adj.label,
        componentType: 'DEDUCTION',
        subCategory: 'OTHER',
        fullAmount: toMoneyString(ded),
        amount: toMoneyString(ded),
        isTaxable: false,
        showOnPayslip: true,
      });
      otherDeductions = otherDeductions.plus(ded);
    } else if (adj.adjustmentType === 'REIMBURSEMENT') {
      const rAmt = amt.abs();
      reimbursementLines.push({
        code: 'ADJ_REIMBURSEMENT',
        name: adj.label,
        componentType: 'REIMBURSEMENT',
        subCategory: 'OTHER',
        fullAmount: toMoneyString(rAmt),
        amount: toMoneyString(rAmt),
        isTaxable: false,
        showOnPayslip: true,
      });
      reimbursements = reimbursements.plus(rAmt);
    } else if (adj.adjustmentType === 'TAX_OVERRIDE') {
      taxOverrideAmount = Decimal.max(amt, zero);
    }
  }

  // Statutory calculations (PF, ESI, PT, TDS)
  let pfEmployee = zero;
  let pfEmployer = zero;
  let esiEmployee = zero;
  let esiEmployer = zero;
  let ptDeduction = zero;
  let tdsDeduction = zero;
  let taxSummary = {
    regime: (input.empStatutory.taxRegime || 'NEW').toUpperCase(),
    projectedAnnualTaxable: '0.00',
    annualTaxPayable: '0.00',
    monthlyTds: '0.00',
  };

  if (input.statutoryEnabled) {
    const pfRes = calculatePf(pfEligibleWage.greaterThan(0) ? pfEligibleWage : basicPay, input.pfRule, input.empStatutory);
    pfEmployee = pfRes.employeePf;
    pfEmployer = pfRes.employerTotal;
    if (pfEmployee.greaterThan(0)) {
      deductionLines.push({
        code: 'PF_EMPLOYEE',
        name: 'Provident Fund (Employee)',
        componentType: 'DEDUCTION',
        subCategory: 'STATUTORY_PF',
        fullAmount: toMoneyString(pfEmployee),
        amount: toMoneyString(pfEmployee),
        isTaxable: false,
        showOnPayslip: true,
      });
    }
    if (pfEmployer.greaterThan(0)) {
      employerLines.push({
        code: 'PF_EMPLOYER',
        name: 'Provident Fund (Employer)',
        componentType: 'EMPLOYER_CONTRIBUTION',
        subCategory: 'STATUTORY_PF',
        fullAmount: toMoneyString(pfEmployer),
        amount: toMoneyString(pfEmployer),
        isTaxable: false,
        showOnPayslip: true,
      });
    }

    const esiRes = calculateEsi(esiEligibleWage.greaterThan(0) ? esiEligibleWage : grossPay, input.esiRule, input.empStatutory);
    esiEmployee = esiRes.employeeEsi;
    esiEmployer = esiRes.employerEsi;
    if (esiEmployee.greaterThan(0)) {
      deductionLines.push({
        code: 'ESI_EMPLOYEE',
        name: 'ESI (Employee)',
        componentType: 'DEDUCTION',
        subCategory: 'STATUTORY_ESI',
        fullAmount: toMoneyString(esiEmployee),
        amount: toMoneyString(esiEmployee),
        isTaxable: false,
        showOnPayslip: true,
      });
    }
    if (esiEmployer.greaterThan(0)) {
      employerLines.push({
        code: 'ESI_EMPLOYER',
        name: 'ESI (Employer)',
        componentType: 'EMPLOYER_CONTRIBUTION',
        subCategory: 'STATUTORY_ESI',
        fullAmount: toMoneyString(esiEmployer),
        amount: toMoneyString(esiEmployer),
        isTaxable: false,
        showOnPayslip: true,
      });
    }

    const ptRes = calculatePt(
      ptEligibleWage.greaterThan(0) ? ptEligibleWage : grossPay,
      input.calendarMonth,
      input.branchState,
      input.ptRule,
      input.empStatutory,
    );
    ptDeduction = ptRes.ptAmount;
    if (ptDeduction.greaterThan(0)) {
      deductionLines.push({
        code: 'PROFESSIONAL_TAX',
        name: `Professional Tax${ptRes.stateUsed ? ` (${ptRes.stateUsed})` : ''}`,
        componentType: 'DEDUCTION',
        subCategory: 'STATUTORY_PT',
        fullAmount: toMoneyString(ptDeduction),
        amount: toMoneyString(ptDeduction),
        isTaxable: false,
        showOnPayslip: true,
      });
    }

    const tdsRes = calculateTds({
      monthlyTaxableIncome: Decimal.max(taxableEarnings.minus(ptDeduction), zero),
      monthlyBasic: basicPay,
      monthlyHraReceived: hraPay,
      ytdTaxableIncomeBeforePeriod: input.ytdTaxableBeforePeriod || 0,
      ytdTdsDeductedBeforePeriod: input.ytdTdsBeforePeriod || 0,
      calendarMonth: input.calendarMonth,
      rule: input.tdsRule,
      emp: input.empStatutory,
    });
    tdsDeduction = taxOverrideAmount !== null ? taxOverrideAmount : tdsRes.monthlyTds;
    taxSummary = {
      regime: tdsRes.regime,
      projectedAnnualTaxable: toMoneyString(tdsRes.projectedAnnualTaxable),
      annualTaxPayable: toMoneyString(tdsRes.annualTaxPayable),
      monthlyTds: toMoneyString(tdsDeduction),
    };
    if (tdsDeduction.greaterThan(0)) {
      deductionLines.push({
        code: 'TDS',
        name: `Income Tax (TDS - ${tdsRes.regime})`,
        componentType: 'DEDUCTION',
        subCategory: 'STATUTORY_TDS',
        fullAmount: toMoneyString(tdsDeduction),
        amount: toMoneyString(tdsDeduction),
        isTaxable: false,
        showOnPayslip: true,
      });
    }
  } else if (taxOverrideAmount !== null && taxOverrideAmount.greaterThan(0)) {
    tdsDeduction = taxOverrideAmount;
    deductionLines.push({
      code: 'TDS',
      name: 'Income Tax Override',
      componentType: 'DEDUCTION',
      subCategory: 'STATUTORY_TDS',
      fullAmount: toMoneyString(tdsDeduction),
      amount: toMoneyString(tdsDeduction),
      isTaxable: false,
      showOnPayslip: true,
    });
  }

  const loanRecovery = roundMoney(D(input.loanRecovery || 0), input.roundingMode);
  if (loanRecovery.greaterThan(0)) {
    deductionLines.push({
      code: 'LOAN_RECOVERY',
      name: 'Loan / Salary Advance Recovery',
      componentType: 'DEDUCTION',
      subCategory: 'LOAN_RECOVERY',
      fullAmount: toMoneyString(loanRecovery),
      amount: toMoneyString(loanRecovery),
      isTaxable: false,
      showOnPayslip: true,
    });
  }

  const totalEarnings = grossPay.plus(arrearsAmount).plus(leaveEncashmentAmount);
  const totalDeductions = pfEmployee
    .plus(esiEmployee)
    .plus(ptDeduction)
    .plus(tdsDeduction)
    .plus(otherDeductions)
    .plus(loanRecovery);
  const employerContributions = pfEmployer.plus(esiEmployer).plus(benefitEmployerCost).plus(customEmployerContributions);
  const netPay = roundMoney(totalEarnings.plus(reimbursements).minus(totalDeductions), 'TWO_DECIMALS');
  const ctcForPeriod = roundMoney(totalEarnings.plus(employerContributions), 'TWO_DECIMALS');

  // Strict reconciliation proof: (totalEarnings + reimbursements - totalDeductions) - netPay === 0.00
  const reconciliationDiff = totalEarnings.plus(reimbursements).minus(totalDeductions).minus(netPay).toDecimalPlaces(2);

  return {
    basicPay: roundMoney(basicPay, 'TWO_DECIMALS'),
    grossPay: roundMoney(grossPay, 'TWO_DECIMALS'),
    totalEarnings: roundMoney(totalEarnings, 'TWO_DECIMALS'),
    pfEmployee: roundMoney(pfEmployee, 'TWO_DECIMALS'),
    pfEmployer: roundMoney(pfEmployer, 'TWO_DECIMALS'),
    esiEmployee: roundMoney(esiEmployee, 'TWO_DECIMALS'),
    esiEmployer: roundMoney(esiEmployer, 'TWO_DECIMALS'),
    ptDeduction: roundMoney(ptDeduction, 'TWO_DECIMALS'),
    tdsDeduction: roundMoney(tdsDeduction, 'TWO_DECIMALS'),
    otherDeductions: roundMoney(otherDeductions, 'TWO_DECIMALS'),
    loanRecovery: roundMoney(loanRecovery, 'TWO_DECIMALS'),
    reimbursements: roundMoney(reimbursements, 'TWO_DECIMALS'),
    arrearsAmount: roundMoney(arrearsAmount, 'TWO_DECIMALS'),
    leaveEncashmentAmount: roundMoney(leaveEncashmentAmount, 'TWO_DECIMALS'),
    totalDeductions: roundMoney(totalDeductions, 'TWO_DECIMALS'),
    employerContributions: roundMoney(employerContributions, 'TWO_DECIMALS'),
    netPay,
    ctcForPeriod,
    overtimePay: roundMoney(overtimePay, 'TWO_DECIMALS'),
    earningsLines,
    deductionLines,
    employerLines,
    reimbursementLines,
    taxSummary,
    reconciliationDiff,
  };
}

// ============================================================================
// Loan & Salary Advance Amortization Schedule Generator
// ============================================================================

export function addPeriodMonths(periodKey: string, monthsToAdd: number): string {
  const [yStr, mStr] = periodKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const total = year * 12 + (month - 1) + monthsToAdd;
  const nextY = Math.floor(total / 12);
  const nextM = (total % 12) + 1;
  return `${nextY}-${String(nextM).padStart(2, '0')}`;
}

export function buildLoanSchedule(params: {
  principalAmount: Prisma.Decimal.Value;
  interestRateAnnualPct: Prisma.Decimal.Value;
  interestMethod: 'ZERO' | 'SIMPLE' | 'REDUCING_BALANCE';
  installmentCount: number;
  startPeriodKey: string;
}): {
  totalPayableAmount: Dec;
  installmentAmount: Dec;
  rows: Array<{
    installmentNumber: number;
    periodKey: string;
    scheduledAmount: Dec;
    principalComponent: Dec;
    interestComponent: Dec;
    balanceAfter: Dec;
  }>;
} {
  const principal = roundMoney(D(params.principalAmount), 'TWO_DECIMALS');
  const count = Math.max(1, Math.trunc(params.installmentCount));
  const ratePct = D(params.interestRateAnnualPct || 0);
  const rows: Array<{
    installmentNumber: number;
    periodKey: string;
    scheduledAmount: Dec;
    principalComponent: Dec;
    interestComponent: Dec;
    balanceAfter: Dec;
  }> = [];

  if (params.interestMethod === 'ZERO' || ratePct.lessThanOrEqualTo(0)) {
    const baseInst = principal.dividedBy(count).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    let remaining = principal;
    for (let i = 1; i <= count; i++) {
      const amt = i === count ? remaining : Decimal.min(baseInst, remaining);
      remaining = remaining.minus(amt).toDecimalPlaces(2);
      rows.push({
        installmentNumber: i,
        periodKey: addPeriodMonths(params.startPeriodKey, i - 1),
        scheduledAmount: amt,
        principalComponent: amt,
        interestComponent: new Decimal(0),
        balanceAfter: remaining,
      });
    }
    return { totalPayableAmount: principal, installmentAmount: rows[0]?.scheduledAmount || principal, rows };
  }

  if (params.interestMethod === 'SIMPLE') {
    const totalInterest = principal
      .times(ratePct)
      .dividedBy(100)
      .times(count)
      .dividedBy(12)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const totalPayable = principal.plus(totalInterest).toDecimalPlaces(2);
    const basePrincipal = principal.dividedBy(count).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const baseInterest = totalInterest.dividedBy(count).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    let remP = principal;
    let remI = totalInterest;
    let remTotal = totalPayable;

    for (let i = 1; i <= count; i++) {
      const pPart = i === count ? remP : basePrincipal;
      const iPart = i === count ? remI : baseInterest;
      const amt = pPart.plus(iPart).toDecimalPlaces(2);
      remP = remP.minus(pPart).toDecimalPlaces(2);
      remI = remI.minus(iPart).toDecimalPlaces(2);
      remTotal = remTotal.minus(amt).toDecimalPlaces(2);
      rows.push({
        installmentNumber: i,
        periodKey: addPeriodMonths(params.startPeriodKey, i - 1),
        scheduledAmount: amt,
        principalComponent: pPart,
        interestComponent: iPart,
        balanceAfter: Decimal.max(remTotal, new Decimal(0)),
      });
    }
    return { totalPayableAmount: totalPayable, installmentAmount: rows[0]?.scheduledAmount || totalPayable, rows };
  }

  // REDUCING_BALANCE (standard EMI formula with final-installment reconciliation)
  const monthlyRate = ratePct.dividedBy(1200);
  const rNum = monthlyRate.toNumber();
  const factor = Math.pow(1 + rNum, count);
  const emi = new Decimal(principal.toNumber() * ((rNum * factor) / (factor - 1))).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  let remPrincipal = principal;
  let totalPayable = new Decimal(0);

  for (let i = 1; i <= count; i++) {
    const interest = remPrincipal.times(monthlyRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const pPart = i === count ? remPrincipal : Decimal.min(emi.minus(interest).toDecimalPlaces(2), remPrincipal);
    const scheduled = pPart.plus(interest).toDecimalPlaces(2);
    remPrincipal = remPrincipal.minus(pPart).toDecimalPlaces(2);
    totalPayable = totalPayable.plus(scheduled);
    rows.push({
      installmentNumber: i,
      periodKey: addPeriodMonths(params.startPeriodKey, i - 1),
      scheduledAmount: scheduled,
      principalComponent: pPart,
      interestComponent: interest,
      balanceAfter: Decimal.max(remPrincipal, new Decimal(0)),
    });
  }

  return { totalPayableAmount: totalPayable.toDecimalPlaces(2), installmentAmount: emi, rows };
}

// ============================================================================
// Retroactive Arrears & Period Variance Calculators
// ============================================================================

export function calculateRetroactiveArrears(params: {
  newMonthlyBasic: Prisma.Decimal.Value;
  newMonthlyGross: Prisma.Decimal.Value;
  newMonthlyEmployerContribution: Prisma.Decimal.Value;
  historicalFinalizedItems: Array<{
    periodKey: string;
    payableDays: Prisma.Decimal.Value;
    calendarDays: Prisma.Decimal.Value;
    basicPay: Prisma.Decimal.Value;
    grossPay: Prisma.Decimal.Value;
    employerContributions: Prisma.Decimal.Value;
  }>;
}): Array<{
  periodKey: string;
  deltaBasic: Dec;
  deltaGross: Dec;
  deltaEmployerContribution: Dec;
  netArrearAmount: Dec;
  breakdown: Record<string, string>;
}> {
  const zero = new Decimal(0);
  const results: Array<{
    periodKey: string;
    deltaBasic: Dec;
    deltaGross: Dec;
    deltaEmployerContribution: Dec;
    netArrearAmount: Dec;
    breakdown: Record<string, string>;
  }> = [];

  for (const item of params.historicalFinalizedItems) {
    const calDays = Decimal.max(D(item.calendarDays), new Decimal(1));
    const ratio = Decimal.min(Decimal.max(D(item.payableDays), zero).dividedBy(calDays), new Decimal(1));
    const revisedBasic = roundMoney(D(params.newMonthlyBasic).times(ratio), 'TWO_DECIMALS');
    const revisedGross = roundMoney(D(params.newMonthlyGross).times(ratio), 'TWO_DECIMALS');
    const revisedEr = roundMoney(D(params.newMonthlyEmployerContribution).times(ratio), 'TWO_DECIMALS');

    const deltaBasic = revisedBasic.minus(D(item.basicPay)).toDecimalPlaces(2);
    const deltaGross = revisedGross.minus(D(item.grossPay)).toDecimalPlaces(2);
    const deltaEr = revisedEr.minus(D(item.employerContributions)).toDecimalPlaces(2);

    if (deltaGross.greaterThan(0)) {
      results.push({
        periodKey: item.periodKey,
        deltaBasic,
        deltaGross,
        deltaEmployerContribution: Decimal.max(deltaEr, zero),
        netArrearAmount: deltaGross,
        breakdown: {
          oldBasic: toMoneyString(item.basicPay),
          revisedBasic: toMoneyString(revisedBasic),
          oldGross: toMoneyString(item.grossPay),
          revisedGross: toMoneyString(revisedGross),
          prorationRatio: ratio.toDecimalPlaces(4).toString(),
        },
      });
    }
  }
  return results;
}

export function computeRunVariance(
  currentItems: Array<{ employeeId: string; employeeCode?: string; fullName?: string; grossPay: Prisma.Decimal.Value; netPay: Prisma.Decimal.Value; totalDeductions: Prisma.Decimal.Value }>,
  previousItems: Array<{ employeeId: string; employeeCode?: string; fullName?: string; grossPay: Prisma.Decimal.Value; netPay: Prisma.Decimal.Value; totalDeductions: Prisma.Decimal.Value }>,
  thresholdPct = 15,
) {
  const prevMap = new Map(previousItems.map((i) => [i.employeeId, i]));
  const currMap = new Map(currentItems.map((i) => [i.employeeId, i]));

  let currGross = new Decimal(0);
  let currNet = new Decimal(0);
  let prevGross = new Decimal(0);
  let prevNet = new Decimal(0);

  const anomalies: Array<{
    employeeId: string;
    employeeCode?: string;
    fullName?: string;
    previousNet: string;
    currentNet: string;
    deltaNet: string;
    deltaPct: number;
    changeType: 'JOINER' | 'LEAVER' | 'HIGH_VARIANCE';
  }> = [];

  for (const c of currentItems) {
    currGross = currGross.plus(D(c.grossPay));
    currNet = currNet.plus(D(c.netPay));
    const p = prevMap.get(c.employeeId);
    if (!p) {
      anomalies.push({
        employeeId: c.employeeId,
        employeeCode: c.employeeCode,
        fullName: c.fullName,
        previousNet: '0.00',
        currentNet: toMoneyString(c.netPay),
        deltaNet: toMoneyString(c.netPay),
        deltaPct: 100,
        changeType: 'JOINER',
      });
      continue;
    }
    const deltaNet = D(c.netPay).minus(D(p.netPay));
    const pct = D(p.netPay).isZero()
      ? 100
      : deltaNet.abs().dividedBy(D(p.netPay).abs()).times(100).toDecimalPlaces(2).toNumber();
    if (pct >= thresholdPct) {
      anomalies.push({
        employeeId: c.employeeId,
        employeeCode: c.employeeCode,
        fullName: c.fullName,
        previousNet: toMoneyString(p.netPay),
        currentNet: toMoneyString(c.netPay),
        deltaNet: toMoneyString(deltaNet),
        deltaPct: pct,
        changeType: 'HIGH_VARIANCE',
      });
    }
  }

  for (const p of previousItems) {
    prevGross = prevGross.plus(D(p.grossPay));
    prevNet = prevNet.plus(D(p.netPay));
    if (!currMap.has(p.employeeId)) {
      anomalies.push({
        employeeId: p.employeeId,
        employeeCode: p.employeeCode,
        fullName: p.fullName,
        previousNet: toMoneyString(p.netPay),
        currentNet: '0.00',
        deltaNet: toMoneyString(D(p.netPay).negated()),
        deltaPct: 100,
        changeType: 'LEAVER',
      });
    }
  }

  const grossDelta = currGross.minus(prevGross);
  const netDelta = currNet.minus(prevNet);
  const netDeltaPct = prevNet.isZero()
    ? 0
    : netDelta.dividedBy(prevNet).times(100).toDecimalPlaces(2).toNumber();

  return {
    previousHeadcount: previousItems.length,
    currentHeadcount: currentItems.length,
    previousTotalGross: toMoneyString(prevGross),
    currentTotalGross: toMoneyString(currGross),
    grossDelta: toMoneyString(grossDelta),
    previousTotalNet: toMoneyString(prevNet),
    currentTotalNet: toMoneyString(currNet),
    netDelta: toMoneyString(netDelta),
    netDeltaPct,
    thresholdPct,
    anomalies,
  };
}
