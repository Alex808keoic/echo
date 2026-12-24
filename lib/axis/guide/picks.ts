/**
 * Qué producto EXACTO elegiría AXIS dentro de cada tipo de la guía (decidido por Alex el 2026-12-15: la app es de uso
 * personal; si se publica para otros, esto es asesoramiento y hay que quitarlo o autorizarse: ver docs/AXIS.md).
 *
 * - La elección es fija y por criterios que se pueden comprobar: índice amplio, comisión baja, tamaño grande,
 *   acumulación y, en renta fija, tu plazo. Nunca por lo que ha subido ni por previsiones.
 * - Nombre, ISIN y comisión se comprobaron en `PICKS_CHECKED` (justETF, FT Markets, OpenFIGI, Finect y HelpMyCash).
 *   Nada sale de la IA: el chat solo puede nombrar lo que está aquí (`chat/semantic.ts`).
 * - Elegir un producto no cambia el encaje: si el tipo no toca todavía (guide/fit.ts), sigue sin tocar.
 * - Cada apartado lleva tres opciones o más: la mejor para ti y en qué se diferencian las otras.
 * - Donde no hay ninguno que merezca la pena, se dice (`none`) y se proponen tres en su lugar.
 * - Las ofertas de cuentas caducan solas (`offerUntil`) y avisan si el BCE mueve los tipos (`savings-rates.ts`).
 */
import { choose, type Candidate, type ChoiceContext, type PickFit } from './choose'
import { letrasNote, rateChangeNote, type SavingsRates } from './savings-rates'
import { SLEEVES, isSmallSplit, type MixPart, type SleeveKey } from '../plan/mix'
import type { AllocationPlan, PlanStep } from '../plan/allocation'
import type { ReconciledProfile } from '../profile/types'

export const PICKS_CHECKED = '2026-12-15'
/** Las cuentas se miran aparte, en la web de cada banco, porque cambian mucho antes. */
export const OFFERS_CHECKED = '2026-12-24'
/** Tipo de depósito del BCE ese día (%): si hoy es otro, su interés puede haber cambiado. */
export const OFFERS_ECB_PCT = 2.75
/** Las comisiones cambian poco; las ofertas de cuentas, cada mes. */
const STALE_DAYS = 180
const STALE_OFFER_DAYS = 45

export type ProductKind = 'Fondo' | 'ETF' | 'ETC' | 'Acción' | 'Cuenta' | 'Deuda pública' | 'Plan de pensiones' | 'Cartera gestionada' | 'Criptomoneda'

export interface Product {
  name: string
  kind: ProductKind
  isin?: string
  /** Código de la DGSFP de un plan de pensiones. */
  code?: string
  /** Comisión total anual (%). */
  feePct?: number
  /** Condiciones que caducan (cuentas). */
  offer?: string
  /** El interés de esa oferta (TAE, %). */
  taePct?: number
  /** Último día en que merece la pena abrirla (`YYYY-MM-DD`): después, Finax deja de proponerla sola. */
  offerUntil?: string
  /** Cómo se le llama al hablar, si no es el nombre recortado («Openbank»). */
  alias?: string
}

const etf = (name: string, isin: string, feePct: number): Product => ({ name, kind: 'ETF', isin, feePct })
const etc = (name: string, isin: string, feePct: number): Product => ({ name, kind: 'ETC', isin, feePct })
const fondo = (name: string, isin: string, feePct: number): Product => ({ name, kind: 'Fondo', isin, feePct })
const accion = (name: string, isin: string): Product => ({ name, kind: 'Acción', isin })
const other = (name: string, kind: ProductKind, extra: Partial<Product> = {}): Product => ({ name, kind, ...extra })

const P = {
  // Mundo
  fidelityWorld: fondo('Fidelity MSCI World Index Fund P-ACC-EUR', 'IE00BYX5NX33', 0.12),
  vanguardGlobal: fondo('Vanguard Global Stock Index Fund EUR Acc', 'IE00B03HD191', 0.18),
  allWorld: etf('Vanguard FTSE All-World UCITS ETF Acc', 'IE00BK5BQT80', 0.14),
  acwi: etf('SPDR MSCI All Country World UCITS ETF Acc', 'IE00B44Z5B48', 0.12),
  sri: etf('iShares MSCI World SRI UCITS ETF Acc', 'IE00BYX2JD69', 0.2),
  fundsmith: fondo('Fundsmith Equity Fund T EUR Acc', 'LU0690375182', 1.09),
  esgAllCap: etf('Vanguard ESG Global All Cap UCITS ETF Acc', 'IE00BNG8L278', 0.24),
  // Países y regiones
  sp500: etf('iShares Core S&P 500 UCITS ETF Acc', 'IE00B5BMR087', 0.07),
  sp500Fund: fondo('Fidelity S&P 500 Index Fund P-ACC-EUR', 'IE00BYX5MX67', 0.06),
  nasdaq: etf('iShares Nasdaq 100 UCITS ETF Acc', 'IE00B53SZB19', 0.3),
  europe: etf('Amundi Core Stoxx Europe 600 UCITS ETF Acc', 'LU0908500753', 0.07),
  eurozone: etf('Xtrackers EURO STOXX 50 UCITS ETF 1C', 'LU0380865021', 0.09),
  spain: etf('Amundi IBEX 35 UCITS ETF Acc', 'FR0010655746', 0.3),
  germany: etf('Xtrackers DAX UCITS ETF 1C', 'LU0274211480', 0.09),
  uk: etf('Vanguard FTSE 100 UCITS ETF Acc', 'IE00BFMXYP42', 0.09),
  japan: etf('iShares Core MSCI Japan IMI UCITS ETF Acc', 'IE00B4L5YX21', 0.12),
  china: etf('iShares MSCI China UCITS ETF Acc', 'IE00BJ5JPG56', 0.28),
  india: etf('iShares MSCI India UCITS ETF Acc', 'IE00BZCQB185', 0.65),
  emerging: etf('iShares Core MSCI Emerging Markets IMI UCITS ETF Acc', 'IE00BKM4GZ66', 0.18),
  emergingFund: fondo('Vanguard Emerging Markets Stock Index Fund EUR Acc', 'IE0031786696', 0.23),
  // Sectores
  tech: etf('Xtrackers MSCI World Information Technology UCITS ETF 1C', 'IE00BM67HT60', 0.25),
  health: etf('Xtrackers MSCI World Health Care UCITS ETF 1C', 'IE00BM67HK77', 0.25),
  energySector: etf('Xtrackers MSCI World Energy UCITS ETF 1C', 'IE00BM67HM91', 0.25),
  financials: etf('Xtrackers MSCI World Financials UCITS ETF 1C', 'IE00BM67HL84', 0.25),
  euroBanks: etf('Amundi Euro Stoxx Banks UCITS ETF Acc', 'LU1829219390', 0.3),
  staples: etf('Xtrackers MSCI World Consumer Staples UCITS ETF 1C', 'IE00BM67HN09', 0.25),
  discretionary: etf('Xtrackers MSCI World Consumer Discretionary UCITS ETF 1C', 'IE00BM67HP23', 0.25),
  industrials: etf('Xtrackers MSCI World Industrials UCITS ETF 1C', 'IE00BM67HV82', 0.25),
  utilities: etf('Xtrackers MSCI World Utilities UCITS ETF 1C', 'IE00BM67HQ30', 0.25),
  communication: etf('Xtrackers MSCI World Communication Services UCITS ETF 1C', 'IE00BM67HR47', 0.25),
  materials: etf('Xtrackers MSCI World Materials UCITS ETF 1C', 'IE00BM67HS53', 0.25),
  // Temas
  ai: etf('Xtrackers Artificial Intelligence & Big Data UCITS ETF 1C', 'IE00BGV5VN51', 0.35),
  semis: etf('VanEck Semiconductor UCITS ETF', 'IE00BMC38736', 0.35),
  quantum: etf('VanEck Quantum Computing UCITS ETF', 'IE0007Y8Y157', 0.55),
  clean: etf('iShares Global Clean Energy Transition UCITS ETF Dist', 'IE00B1XNHC34', 0.65),
  hydrogen: etf('L&G Hydrogen Economy UCITS ETF', 'IE00BMYDM794', 0.49),
  robotics: etf('iShares Automation & Robotics UCITS ETF', 'IE00BYZK4552', 0.4),
  cyber: etf('iShares Digital Security UCITS ETF Acc', 'IE00BG0J4C88', 0.4),
  defense: etf('VanEck Defense UCITS ETF', 'IE000YYE6WK5', 0.55),
  ageing: etf('iShares Ageing Population UCITS ETF', 'IE00BYZK4669', 0.4),
  // Factores y dividendos
  value: etf('iShares Edge MSCI World Value Factor UCITS ETF', 'IE00BP3QZB59', 0.25),
  small: etf('iShares MSCI World Small Cap UCITS ETF', 'IE00BF4RFH31', 0.35),
  quality: etf('iShares Edge MSCI World Quality Factor UCITS ETF', 'IE00BP3QZ601', 0.25),
  momentum: etf('iShares Edge MSCI World Momentum Factor UCITS ETF', 'IE00BP3QZ825', 0.25),
  minVol: etf('iShares Edge MSCI World Minimum Volatility UCITS ETF Acc', 'IE00B8FHGS14', 0.3),
  multifactor: etf('JPMorgan Global Equity Multi-Factor UCITS ETF Acc', 'IE00BJRCLL96', 0.19),
  highDividend: etf('Vanguard FTSE All-World High Dividend Yield UCITS ETF Acc', 'IE00BK5BR626', 0.29),
  aristocrats: etf('SPDR S&P Global Dividend Aristocrats UCITS ETF Dist', 'IE00B9CQXS71', 0.45),
  euroDividend: etf('SPDR S&P Euro Dividend Aristocrats UCITS ETF Dist', 'IE00B5M1WJ87', 0.3),
  emDividend: etf('SPDR S&P Emerging Markets Dividend Aristocrats UCITS ETF Dist', 'IE00B6YX5B26', 0.55),
  // Renta fija y monetario
  globalBondFund: fondo('Vanguard Global Bond Index Fund EUR Hedged Acc', 'IE00B18GC888', 0.15),
  shortBondFund: fondo('Vanguard Global Short-Term Bond Index Fund EUR Hedged Acc', 'IE00BH65QP47', 0.15),
  euroGovFund: fondo('Vanguard Euro Government Bond Index Fund EUR Acc', 'IE0007472990', 0.12),
  globalBond: etf('Vanguard Global Aggregate Bond UCITS ETF EUR Hedged Acc', 'IE00BG47KH54', 0.08),
  shortGov: etf('iShares Euro Government Bond 1-3yr UCITS ETF Acc', 'IE00B3VTMJ91', 0.15),
  euroGov: etf('Vanguard EUR Eurozone Government Bond UCITS ETF Acc', 'IE00BH04GL39', 0.07),
  euroCorp: etf('iShares Core EUR Corporate Bond UCITS ETF Acc', 'IE00BF11F565', 0.09),
  inflation: etf('iShares Euro Inflation Linked Government Bond UCITS ETF', 'IE00B0M62X26', 0.09),
  highYield: etf('Xtrackers EUR High Yield Corporate Bond UCITS ETF 1C', 'LU1109943388', 0.2),
  ibonds2028: etf('iShares iBonds Dec 2028 Term EUR Corporate UCITS ETF Acc', 'IE0008UEVOE0', 0.12),
  groupama: fondo('Groupama Trésorerie IC', 'FR0000989626', 0.07),
  axaCash: fondo('AXA Trésor Court Terme C', 'FR0000447823', 0.05),
  overnight: etf('Xtrackers II EUR Overnight Rate Swap UCITS ETF 1C', 'LU0290358497', 0.1),
  letras12: other('Letras del Tesoro a 12 meses', 'Deuda pública'),
  letras6: other('Letras del Tesoro a 6 meses', 'Deuda pública'),
  bono3: other('Bono del Estado a 3 años', 'Deuda pública'),
  bono5: other('Bono del Estado a 5 años', 'Deuda pública'),
  // Mixtos: la parte en acciones va en el nombre
  life20: etf('Vanguard LifeStrategy 20% Equity UCITS ETF Acc', 'IE00BMVB5K07', 0.25),
  life40: etf('Vanguard LifeStrategy 40% Equity UCITS ETF Acc', 'IE00BMVB5M21', 0.25),
  life60: etf('Vanguard LifeStrategy 60% Equity UCITS ETF Acc', 'IE00BMVB5P51', 0.25),
  life80: etf('Vanguard LifeStrategy 80% Equity UCITS ETF Acc', 'IE00BMVB5R75', 0.25),
  // Materias primas e inmobiliario
  gold: etc('Invesco Physical Gold ETC', 'IE00B579F325', 0.12),
  goldAlt: etc('iShares Physical Gold ETC', 'IE00B4ND3602', 0.12),
  silver: etc('iShares Physical Silver ETC', 'IE00B4NCWG09', 0.2),
  brent: etc('WisdomTree Brent Crude Oil', 'JE00B78CGV99', 0.49),
  copper: etc('WisdomTree Copper', 'GB00B15KXQ89', 0.49),
  agriculture: etc('WisdomTree Agriculture', 'GB00B15KYH63', 0.49),
  commodities: etf('iShares Diversified Commodity Swap UCITS ETF', 'IE00BDFL4P12', 0.19),
  realEstate: etf('HSBC FTSE EPRA NAREIT Developed UCITS ETF Acc', 'IE000G6GSP88', 0.24),
  // Empresas
  berkshire: accion('Berkshire Hathaway (clase B)', 'US0846707026'),
  microsoft: accion('Microsoft', 'US5949181045'),
  inditex: accion('Inditex', 'ES0148396007'),
  jnj: accion('Johnson & Johnson', 'US4781601046'),
  pg: accion('Procter & Gamble', 'US7427181091'),
  iberdrola: accion('Iberdrola', 'ES0144580Y14'),
  alphabet: accion('Alphabet (clase A)', 'US02079K3059'),
  asml: accion('ASML', 'NL0010273215'),
  nvidia: accion('Nvidia', 'US67066G1040'),
  merlin: accion('Merlin Properties', 'ES0105025003'),
  colonial: accion('Colonial SFL', 'ES0139140174'),
  realty: accion('Realty Income', 'US7561091049'),
  // Otros
  openbank: other('Cuenta de ahorro de Openbank', 'Cuenta', { alias: 'Openbank', taePct: 3.25, offer: '3,25 % TAE los 12 primeros meses, sin límite de saldo; solo clientes nuevos y con un Bizum al mes' }),
  tradeRepublic: other('Cuenta de Trade Republic', 'Cuenta', { alias: 'Trade Republic', taePct: 4.07, offer: '4,07 % TAE hasta 20.000 € y hasta el 1 de marzo de 2027; solo clientes nuevos; repartido entre bancos y fondos de liquidez', offerUntil: '2027-01-31' }),
  pension: other('MyInvestor Indexado Global Stock PP', 'Plan de pensiones', { code: 'N5396', feePct: 0.38 }),
  pensionAlt: other('Indexa Más Rentabilidad Acciones PP', 'Plan de pensiones', { code: 'N5138', feePct: 0.49 }),
  indexa: other('Cartera de fondos de Indexa Capital', 'Cartera gestionada', { alias: 'Indexa Capital' }),
  bitcoin: other('Bitcoin', 'Criptomoneda'),
  ethereum: other('Ethereum', 'Criptomoneda'),
  bitcoinEtp: etc('CoinShares Physical Bitcoin', 'GB00BLD4ZL17', 0.15),
  // Ampliación (2026-12-15): tres o más opciones por apartado
  coreWorld: etf('iShares Core MSCI World UCITS ETF Acc', 'IE00B4L5Y983', 0.2),
  invescoWorld: etf('Invesco FTSE All-World UCITS ETF Acc', 'IE000716YHJ7', 0.15),
  sriAmundi: etf('Amundi Index MSCI World SRI PAB UCITS ETF DR', 'LU1861134382', 0.18),
  sriUbs: etf('UBS MSCI World Socially Responsible UCITS ETF Acc', 'LU0950674332', 0.22),
  magallanes: fondo('Magallanes European Equity M', 'ES0159259011', 1.81),
  seilern: fondo('Seilern World Growth EUR U R', 'IE00B2NXKW18', 1.62),
  us500Fund: fondo('Vanguard U.S. 500 Stock Index Fund EUR Acc', 'IE0032126645', 0.1),
  sp500Vanguard: etf('Vanguard S&P 500 UCITS ETF Acc', 'IE00BFMXXD54', 0.07),
  nasdaqX: etf('Xtrackers Nasdaq 100 UCITS ETF 1C', 'IE00BMFKG444', 0.2),
  nasdaqInvesco: etf('Invesco EQQQ Nasdaq-100 UCITS ETF Acc', 'IE00BFZXGZ54', 0.3),
  europeCore: etf('iShares Core MSCI Europe UCITS ETF Acc', 'IE00B4K48X80', 0.12),
  europeX: etf('Xtrackers STOXX Europe 600 UCITS ETF 1C', 'LU0328475792', 0.2),
  eurozoneCore: etf('iShares Core EURO STOXX 50 UCITS ETF Acc', 'IE00B53L3W79', 0.1),
  spainBbva: etf('BBVA Acción IBEX 35 ETF', 'ES0105336038', 0.38),
  germanyAmundi: etf('Amundi Core DAX UCITS ETF Dist', 'LU2611732046', 0.08),
  germanyCore: etf('iShares Core DAX UCITS ETF Acc', 'DE0005933931', 0.16),
  ukCore: etf('iShares Core FTSE 100 UCITS ETF Acc', 'IE00B53HP851', 0.07),
  japanVanguard: etf('Vanguard FTSE Japan UCITS ETF Acc', 'IE00BFMXYX26', 0.1),
  japanX: etf('Xtrackers MSCI Japan UCITS ETF 1C', 'LU0274209740', 0.12),
  chinaHsbc: etf('HSBC MSCI China UCITS ETF Acc', 'IE0007P4PBU1', 0.28),
  indiaX: etf('Xtrackers MSCI India Swap UCITS ETF 1C', 'LU0514695187', 0.19),
  emergingVanguard: etf('Vanguard FTSE Emerging Markets UCITS ETF Acc', 'IE00BK5BR733', 0.17),
  emergingX: etf('Xtrackers MSCI Emerging Markets UCITS ETF 1C', 'IE00BTJRMP35', 0.18),
  emergingFidelity: fondo('Fidelity MSCI Emerging Markets Index Fund P-ACC-EUR', 'IE00BYX5M476', 0.2),
  techSpdr: etf('SPDR MSCI World Technology UCITS ETF', 'IE00BYTRRD19', 0.3),
  healthSpdr: etf('SPDR MSCI World Health Care UCITS ETF', 'IE00BYTRRB94', 0.3),
  energySpdr: etf('SPDR MSCI World Energy UCITS ETF', 'IE00BYTRR863', 0.3),
  financialsSpdr: etf('SPDR MSCI World Financials UCITS ETF', 'IE00BYTRR970', 0.3),
  banks600: etf('Amundi STOXX Europe 600 Banks UCITS ETF Acc', 'LU1834983477', 0.3),
  staplesSpdr: etf('SPDR MSCI World Consumer Staples UCITS ETF', 'IE00BYTRR756', 0.3),
  discretionarySpdr: etf('SPDR MSCI World Consumer Discretionary UCITS ETF', 'IE00BYTRR640', 0.3),
  industrialsSpdr: etf('SPDR MSCI World Industrials UCITS ETF', 'IE00BYTRRC02', 0.3),
  utilitiesSpdr: etf('SPDR MSCI World Utilities UCITS ETF', 'IE00BYTRRH56', 0.3),
  communicationSpdr: etf('SPDR MSCI World Communication Services UCITS ETF', 'IE00BYTRRG40', 0.3),
  materialsSpdr: etf('SPDR MSCI World Materials UCITS ETF', 'IE00BYTRRF33', 0.3),
  aiWisdom: etf('WisdomTree Artificial Intelligence UCITS ETF Acc', 'IE00BDVPNG13', 0.4),
  aiLg: etf('L&G Artificial Intelligence UCITS ETF', 'IE00BK5BCD43', 0.49),
  semisIshares: etf('iShares MSCI Global Semiconductors UCITS ETF Acc', 'IE000I8KRLL9', 0.35),
  quantumWisdom: etf('WisdomTree Quantum Computing UCITS ETF Acc', 'IE000W8WMSL2', 0.5),
  quantumIshares: etf('iShares Quantum Computing UCITS ETF Acc', 'IE000C6ITGC8', 0.5),
  cleanLg: etf('L&G Clean Energy UCITS ETF', 'IE00BK5BCH80', 0.49),
  hydrogenAmundi: etf('Amundi Global Hydrogen UCITS ETF Acc', 'FR0010930644', 0.45),
  robo: etf('L&G ROBO Global Robotics and Automation UCITS ETF', 'IE00BMW3QX54', 0.8),
  cyberLg: etf('L&G Cyber Security UCITS ETF', 'IE00BYPLS672', 0.69),
  cyberWisdom: etf('WisdomTree Cybersecurity UCITS ETF Acc', 'IE00BLPK3577', 0.45),
  defenseIshares: etf('iShares Global Aerospace & Defence UCITS ETF Acc', 'IE000U9ODG19', 0.35),
  defenseGlobalX: etf('Global X Defence Tech UCITS ETF Acc', 'IE000JCW3DZ3', 0.5),
  healthInnovation: etf('iShares Healthcare Innovation UCITS ETF', 'IE00BYZK4776', 0.4),
  smallX: etf('Xtrackers MSCI World Small Cap UCITS ETF 1C', 'IE000F354Q61', 0.25),
  smallSpdr: etf('SPDR MSCI World Small Cap UCITS ETF Acc', 'IE00BCBJG560', 0.45),
  valueX: etf('Xtrackers MSCI World Value UCITS ETF 1C', 'IE00BL25JM42', 0.25),
  valueEurope: etf('iShares Edge MSCI Europe Value Factor UCITS ETF', 'IE00BQN1K901', 0.25),
  qualityX: etf('Xtrackers MSCI World Quality UCITS ETF 1C', 'IE00BL25JL35', 0.25),
  qualityEurope: etf('iShares Edge MSCI Europe Quality Factor UCITS ETF', 'IE00BQN1K562', 0.25),
  momentumX: etf('Xtrackers MSCI World Momentum UCITS ETF 1C', 'IE00BL25JP72', 0.25),
  momentumEurope: etf('iShares Edge MSCI Europe Momentum Factor UCITS ETF', 'IE00BQN1K786', 0.25),
  minVolX: etf('Xtrackers MSCI World Minimum Volatility UCITS ETF 1C', 'IE00BL25JN58', 0.25),
  minVolEurope: etf('iShares Edge MSCI Europe Minimum Volatility UCITS ETF', 'IE00B86MWN23', 0.25),
  multifactorIshares: etf('iShares STOXX World Equity Multifactor UCITS ETF Acc', 'IE00BZ0PKT83', 0.3),
  multifactorHsbc: etf('HSBC Multi-Factor Worldwide Equity UCITS ETF', 'IE00BKZGB098', 0.25),
  dividendLeaders: etf('VanEck Morningstar Developed Markets Dividend Leaders UCITS ETF', 'NL0011683594', 0.38),
  dividendQuality: etf('iShares MSCI World Quality Dividend Advanced UCITS ETF Dist', 'IE00BYYHSQ67', 0.38),
  euroDividendIshares: etf('iShares Euro Dividend UCITS ETF', 'IE00B0M62S72', 0.4),
  euroDividendAcc: etf('iShares EURO STOXX Select Dividend 30 UCITS ETF Acc', 'DE000A2QP380', 0.32),
  emDividendFidelity: etf('Fidelity Emerging Markets Quality Income UCITS ETF Acc', 'IE00BYSX4846', 0.5),
  emDividendIshares: etf('iShares Emerging Markets Dividend UCITS ETF', 'IE00B652H904', 0.65),
  globalBondIshares: etf('iShares Core Global Aggregate Bond UCITS ETF EUR Hedged Acc', 'IE00BDBRDM35', 0.1),
  globalBondAmundi: etf('Amundi Core Global Aggregate Bond UCITS ETF EUR Hedged Acc', 'LU1708330318', 0.1),
  shortGovX: etf('Xtrackers Eurozone Government Bond 1-3 UCITS ETF 1C', 'LU0290356871', 0.1),
  euroGovIshares: etf('iShares Core EUR Government Bond UCITS ETF Acc', 'IE0008U15456', 0.07),
  euroGovSpdr: etf('SPDR Bloomberg Euro Government Bond UCITS ETF Acc', 'IE00BMYHQM42', 0.07),
  corpVanguard: etf('Vanguard EUR Corporate Bond UCITS ETF Acc', 'IE00BGYWT403', 0.07),
  corpX: etf('Xtrackers II EUR Corporate Bond UCITS ETF 1C', 'LU0478205379', 0.09),
  inflationAmundi: etf('Amundi Euro Government Inflation-Linked Bond UCITS ETF Acc', 'LU1650491282', 0.09),
  inflationX: etf('Xtrackers Eurozone Inflation-Linked Bond UCITS ETF 1C', 'LU0290358224', 0.15),
  highYieldAmundi: etf('Amundi Core EUR High Yield Bond UCITS ETF Acc', 'LU2970735911', 0.15),
  highYieldIshares: etf('iShares EUR High Yield Corporate Bond UCITS ETF Acc', 'IE00BF3N7094', 0.5),
  ibonds2027: etf('iShares iBonds Dec 2027 Term EUR Corporate UCITS ETF Acc', 'IE000ZOI8OK5', 0.12),
  ibonds2029: etf('iShares iBonds Dec 2029 Term EUR Corporate UCITS ETF Acc', 'IE000SNLFDR7', 0.12),
  letras3: other('Letras del Tesoro a 3 meses', 'Deuda pública'),
  bono10: other('Obligación del Estado a 10 años', 'Deuda pública'),
  goldAmundi: etc('Amundi Physical Gold ETC', 'FR0013416716', 0.12),
  silverInvesco: etc('Invesco Physical Silver', 'IE00B43VDT70', 0.19),
  silverWisdom: etc('WisdomTree Physical Silver', 'JE00B1VS3333', 0.49),
  brentCheap: etc('WisdomTree Bloomberg Brent Crude Oil', 'IE00BVFZGD11', 0.25),
  industrialMetals: etc('WisdomTree Industrial Metals', 'GB00B15KYG56', 0.49),
  transitionMetals: etc('WisdomTree Energy Transition Metals', 'XS2425848053', 0.45),
  grains: etc('WisdomTree Grains', 'GB00B15KYL00', 0.49),
  realEstateAmundi: etf('Amundi FTSE EPRA NAREIT Global UCITS ETF Acc', 'LU1437018838', 0.24),
  realEstateVaneck: etf('VanEck Global Real Estate UCITS ETF', 'NL0009690239', 0.25),
  privateEquity: etf('iShares Listed Private Equity UCITS ETF', 'IE00B1TXHL60', 0.75),
  // Nombres de empresa que no se confundan con una palabra corriente («meta») ni con una compra del usuario («Amazon»).
  apple: accion('Apple Inc.', 'US0378331005'),
  sap: accion('SAP SE', 'DE0007164600'),
  amazon: accion('Amazon.com', 'US0231351067'),
  meta: accion('Meta Platforms', 'US30303M1027'),
  visa: accion('Visa Inc.', 'US92826C8394'),
  nestle: accion('Nestlé', 'CH0038863350'),
  cocaCola: accion('The Coca-Cola Company', 'US1912161007'),
  walmart: accion('Walmart', 'US9311421039'),
  lvmh: accion('LVMH', 'FR0000121014'),
  lilly: accion('Eli Lilly', 'US5324571083'),
  novo: accion('Novo Nordisk', 'DK0062498333'),
  medtronic: accion('Medtronic', 'IE00BTN1Y115'),
  shell: accion('Shell plc', 'GB00BP6MXD84'),
  total: accion('TotalEnergies', 'FR0000120271'),
  repsol: accion('Repsol', 'ES0173516115'),
  naturgy: accion('Naturgy', 'ES0116870314'),
  endesa: accion('Endesa', 'ES0130670112'),
  nextera: accion('NextEra Energy', 'US65339F1012'),
  veolia: accion('Veolia', 'FR0000124141'),
  vestas: accion('Vestas', 'DK0061539921'),
  jpm: accion('JPMorgan Chase', 'US46625H1005'),
  santander: accion('Banco Santander', 'ES0113900J37'),
  bbva: accion('BBVA', 'ES0113211835'),
  siemens: accion('Siemens', 'DE0007236101'),
  airbus: accion('Airbus', 'NL0000235190'),
  honeywell: accion('Honeywell', 'US4385161066'),
  abb: accion('ABB', 'CH0012221716'),
  telekom: accion('Deutsche Telekom', 'DE0005557508'),
  telefonica: accion('Telefónica', 'ES0178430E18'),
  linde: accion('Linde plc', 'IE000S9YS762'),
  airLiquide: accion('Air Liquide', 'FR0000120073'),
  bhp: accion('BHP Group', 'AU000000BHP4'),
  tsmc: accion('TSMC (ADR)', 'US8740391003'),
  ibm: accion('IBM', 'US4592001014'),
  paloAlto: accion('Palo Alto Networks', 'US6974351057'),
  rheinmetall: accion('Rheinmetall', 'DE0007030009'),
  viscofan: accion('Viscofan', 'ES0184262212'),
  vidrala: accion('Vidrala', 'ES0183746314'),
  cie: accion('CIE Automotive', 'ES0105630315'),
  threeI: accion('3i Group', 'GB00B1YW4409'),
  partners: accion('Partners Group', 'CH0024608827'),
  urw: accion('Unibail-Rodamco-Westfield', 'FR0013326246'),
  prologis: accion('Prologis', 'US74340W1036'),
  myinvestorAccount: other('Cuenta remunerada de MyInvestor', 'Cuenta', { taePct: 2.75, offer: '2,75 % TAE los 6 primeros meses, hasta 70.000 €; solo clientes nuevos; después, 0,3 % si no inviertes con ellos' }),
  pensionUs: other('MyInvestor Indexado S&P 500 PP', 'Plan de pensiones', { feePct: 0.38 }),
  myinvestor: other('Carteras indexadas de MyInvestor', 'Cartera gestionada'),
  finizens: other('Carteras de Finizens', 'Cartera gestionada', { alias: 'Finizens' }),
  solana: other('Solana (SOL)', 'Criptomoneda'),
  xrp: other('XRP', 'Criptomoneda'),
  bitcoinIshares: etc('iShares Bitcoin ETP', 'XS2940466316', 0.15),
  eurc: other('EURC (Circle)', 'Criptomoneda'),
  usdc: other('USDC (Circle)', 'Criptomoneda'),
  eure: other('EURe (Monerium)', 'Criptomoneda'),
}

export const ALL_PRODUCTS: readonly Product[] = Object.values(P)
/** El producto del catálogo con ese ISIN o con ese nombre exacto. */
export const productByIsin = (isin: string): Product | undefined => ALL_PRODUCTS.find((p) => p.isin === isin)
export const productByName = (name: string): Product | undefined => ALL_PRODUCTS.find((p) => p.name.toLowerCase() === name.trim().toLowerCase())

/** Una de las otras opciones, con en qué se diferencia de la elegida. */
export interface Option {
  product: Product
  why: string
}

export interface ProductPick {
  /** Dentro del tipo, para qué (un país, un sector…). Vacío si el tipo solo tiene una elección. */
  label: string
  /** Minúsculas y sin tildes. */
  keywords: readonly string[]
  /** La elegida (en pantalla, «La mejor para ti» solo si el tipo encaja con tu plan). */
  main: Product
  why: string
  /** Al menos dos más (tres opciones en total, pedido por Alex el 2026-12-15). */
  alternatives: readonly Option[]
  /** Segundo producto que lo completa, con su peso (%). */
  companion?: { product: Product; pct: number }
  /** Solo si se ha elegido comparando con tus datos (`choose.ts`): por qué, dónde y cuánto cuesta cada uno. */
  fit?: PickFit
}

export type TypePicks = { kind: 'picks'; picks: readonly ProductPick[] } | { kind: 'none'; reason: string; instead: readonly Option[] }

export interface PickContext {
  /** Plazo largo (más de 5 años). Sin saberlo, se elige lo prudente. */
  longHorizon: boolean
  /** Parte en acciones de lo diversificado de tu mezcla (0–100), si el plan invierte. */
  equityPct: number | null
  /** Menor de edad: las cuentas y plataformas las tiene que abrir un adulto. */
  minor?: boolean
  /** Tus datos para elegir comparando; sin ellos, la elección general. */
  choice?: ChoiceContext
}

const o = (product: Product, why: string): Option => ({ product, why })
const pick = (label: string, keywords: readonly string[], main: Product, why: string, ...alternatives: Option[]): ProductPick => ({ label, keywords, main, why, alternatives })
const many = (...picks: ProductPick[]): TypePicks => ({ kind: 'picks', picks })
const only = (main: Product, why: string, ...alternatives: Option[]): TypePicks => many(pick('', [], main, why, ...alternatives))
export const offerExpired = (p: Product, asOf: string | undefined): boolean => p.offerUntil !== undefined && asOf !== undefined && asOf > p.offerUntil
/** Sin las opciones caducadas. Si caduca la elegida, pasa a serlo la siguiente; si se queda corta, se completa con `fill`. */
function withoutExpired(picks: TypePicks, asOf: string | undefined, fill: readonly Option[]): TypePicks {
  if (picks.kind === 'none' || asOf === undefined) return picks
  return {
    kind: 'picks',
    picks: picks.picks.map((p) => {
      const all = [o(p.main, p.why), ...p.alternatives].filter((x) => !offerExpired(x.product, asOf))
      for (const f of fill) if (all.length < 3 && !all.some((x) => x.product === f.product)) all.push(f)
      const [main, ...alternatives] = all
      return main ? { ...p, main: main.product, why: main.why, alternatives } : p
    }),
  }
}
/** Añade al motivo de la cuenta lo que dicen los tipos de hoy: si han cambiado desde que se miró y si las Letras dan más. */
function withRates(picks: TypePicks, rates: SavingsRates | undefined): TypePicks {
  if (picks.kind === 'none') return picks
  return {
    kind: 'picks',
    picks: picks.picks.map((p) => {
      const notes = [rateChangeNote(rates, OFFERS_ECB_PCT), p.main.taePct !== undefined ? letrasNote(rates, p.main.taePct) : null].filter((n) => n !== null)
      return notes.length > 0 ? { ...p, why: [p.why, ...notes].join(' ') } : p
    }),
  }
}
const none = (reason: string, ...instead: Option[]): TypePicks => ({ kind: 'none', reason, instead })

const FUND_WORLD = o(P.fidelityWorld, 'Más de 1.000 empresas de países desarrollados, muy barato y con traspaso sin impuestos.')
const ETF_WORLD = o(P.allWorld, 'También lleva países emergentes. Se compra en bolsa y no tiene traspaso.')
const SAFE_LETRAS = o(P.letras12, 'Sabes cuánto cobras desde el principio y lo paga el Estado.')
const CASH_FUND = o(P.groupama, 'Se mueve muy poco y puedes sacarlo en pocos días.')
const SHORT_BONDS = o(P.shortBondFund, 'Muchos bonos de calidad de corto plazo: se mueve poco.')
/** Donde no hay ninguno bueno y buscabas crecer. */
const INSTEAD_GROW = [ETF_WORLD, FUND_WORLD, o(P.life60, 'Si quieres menos sustos: un 60 % en acciones y el resto en bonos.')]
/** Donde no hay ninguno bueno y buscabas seguridad. */
const INSTEAD_SAFE = [SAFE_LETRAS, CASH_FUND, SHORT_BONDS]

const GLOBAL_FUND = pick(
  '',
  [],
  P.fidelityWorld,
  'Reparte tu dinero entre más de 1.000 grandes empresas de países desarrollados, es de los más baratos y reinvierte lo que gana. En España puedes pasarlo a otro fondo sin pagar impuestos. No lleva países emergentes; si los quieres, la opción es el ETF mundial.',
  o(P.vanguardGlobal, 'Hace casi lo mismo y también tiene traspaso, pero cuesta algo más.'),
  ETF_WORLD,
)
const BONDS_LONG = pick(
  '',
  [],
  P.globalBondFund,
  'Miles de bonos de calidad de todo el mundo, con la divisa cubierta a euros y comisión baja.',
  o(P.euroGovFund, 'Solo estados de la zona euro: más sencillo, pero menos repartido.'),
  o(P.globalBond, 'Lo mismo en ETF y más barato, pero sin traspaso.'),
)
const BONDS_SHORT = pick(
  '',
  [],
  P.shortBondFund,
  'Bonos de calidad de corto plazo, con la divisa cubierta a euros: con tu plazo interesa que se mueva poco cuando cambian los tipos.',
  o(P.shortGovX, 'Solo estados de la zona euro, a 1–3 años. Más barato, pero es un ETF y no tiene traspaso.'),
  o(P.groupama, 'Todavía más tranquilo: deuda a muy corto plazo, a cambio de ganar menos a la larga.'),
)
const SMALL_CAP = pick(
  '',
  [],
  P.small,
  'Tiene más riesgo que un índice mundial normal, pero reparte entre más de 3.000 empresas pequeñas: si una quiebra, casi no lo notas. Con una sola acción podrías perderlo casi todo.',
  o(P.emerging, 'Casi 3.000 empresas de países emergentes. El riesgo es político y de divisa.'),
  o(P.berkshire, 'Si prefieres una empresa suelta: tiene muchos negocios distintos dentro.'),
)

/* Los que se comparan con tus datos (choose.ts). El primero de cada lista es la elección general, sin datos. */
const WORLD: readonly Candidate[] = [
  { product: P.fidelityWorld, scope: 'developed', about: 'Más de 1.200 grandes empresas de países desarrollados. Muy barato.' },
  { product: P.fidelityWorld, scope: 'whole', companion: { product: P.emergingFidelity, pct: 10 }, about: 'Más de 1.200 grandes empresas de países desarrollados y, en el segundo fondo, las de países emergentes.' },
  { product: P.vanguardGlobal, scope: 'developed', about: 'El mismo índice de países desarrollados, en un fondo mucho más grande y algo más caro.' },
  { product: P.acwi, scope: 'whole', about: 'Unas 2.200 empresas de países desarrollados y emergentes en un solo ETF; un 63 % es de EE. UU.' },
  { product: P.allWorld, scope: 'whole', childRefund: true, about: 'Unas 3.500 empresas de países desarrollados y emergentes: el más grande de los comparados; un 60 % es de EE. UU.' },
  { product: P.coreWorld, scope: 'developed', about: 'Solo países desarrollados, en un ETF muy grande.' },
  { product: P.esgAllCap, scope: 'whole', ethical: true, childRefund: true, about: 'Unas 5.700 empresas de todo el mundo, sin sectores como armas o tabaco.' },
  { product: P.sri, scope: 'developed', ethical: true, drawback: { points: 0.05, text: 'Bastantes menos empresas.' }, about: 'Solo las empresas mejor valoradas en lo social y ambiental de cada sector: bastantes menos.' },
]
const BONDS_LONG_LIST: readonly Candidate[] = [
  { product: P.globalBondFund, about: 'Miles de bonos de calidad de todo el mundo, con la divisa cubierta a euros.' },
  { product: P.globalBond, about: 'Lo mismo en ETF: más de 10.000 bonos de calidad de todo el mundo, con la divisa cubierta a euros.' },
  { product: P.euroGovFund, drawback: { points: 0.1, text: 'Solo estados del euro.' }, about: 'Solo estados de la zona euro: más sencillo, pero menos repartido.' },
  { product: P.euroGov, drawback: { points: 0.1, text: 'Solo estados del euro.' }, about: 'Solo estados de la zona euro, en ETF: menos repartido.' },
]
const BONDS_SHORT_LIST: readonly Candidate[] = [
  { product: P.shortBondFund, about: 'Bonos de calidad de corto plazo, con la divisa cubierta a euros: se mueve poco cuando cambian los tipos.' },
  { product: P.shortGovX, drawback: { points: 0.03, text: 'Solo estados del euro.' }, about: 'Deuda de estados de la zona euro que vence en 1 a 3 años, en ETF: se mueve muy poco.' },
  { product: P.shortGov, drawback: { points: 0.03, text: 'Solo estados del euro.' }, about: 'Deuda de estados de la zona euro a 1–3 años, en otro ETF.' },
  { product: P.groupama, drawback: { points: 0.2, text: 'Más tranquilo, pero a la larga se espera menos.' }, about: 'Deuda a muy corto plazo: todavía más tranquilo, a cambio de ganar menos a la larga.' },
]

function chosen(list: readonly Candidate[], choice: ChoiceContext, part: 'equity' | 'bonds', years: number, only?: 'fund' | 'etf'): ProductPick {
  const { main, others, fit } = choose(list, choice, part, years, productNames, only)
  return { ...pick('', [], main.product, main.about, ...others.map((c) => o(c.product, c.about))), ...(main.companion ? { companion: main.companion } : {}), fit }
}
const worldPick = (choice?: ChoiceContext, only?: 'fund' | 'etf'): ProductPick => (choice ? chosen(WORLD, choice, 'equity', 10, only) : GLOBAL_FUND)
const bondPick = (longHorizon: boolean, choice?: ChoiceContext, only?: 'fund' | 'etf'): ProductPick => {
  if (!choice) return longHorizon ? BONDS_LONG : BONDS_SHORT
  return longHorizon && !choice.risingRates ? chosen(BONDS_LONG_LIST, choice, 'bonds', 10, only) : chosen(BONDS_SHORT_LIST, choice, 'bonds', longHorizon ? 10 : 4, only)
}

/** El fondo mixto de proporción más parecida a la de tu mezcla, y los de al lado. */
export function mixedPick({ equityPct }: { equityPct: number | null }): ProductPick {
  const options: Array<[number, Product]> = [
    [20, P.life20],
    [40, P.life40],
    [60, P.life60],
    [80, P.life80],
  ]
  const target = equityPct ?? 60
  const [[pct, main], ...rest] = [...options].sort((a, b) => Math.abs(a[0] - target) - Math.abs(b[0] - target) || a[0] - b[0])
  const why =
    equityPct === null
      ? `Lleva un ${pct} % en acciones de todo el mundo y el resto en bonos, y se reequilibra solo.`
      : `Lleva un ${pct} % en acciones de todo el mundo y el resto en bonos: es el más parecido a tu mezcla (${equityPct} % en acciones) y se reequilibra solo.`
  return pick(
    '',
    [],
    main,
    `${why} Es un ETF: se compra en bolsa y no se puede traspasar sin impuestos como un fondo.`,
    ...rest.slice(0, 2).map(([p, product]) => o(product, p < pct ? `Más tranquilo: un ${p} % en acciones. Cae menos, pero a la larga se espera que gane menos.` : `Más movido: un ${p} % en acciones. Se espera más a la larga, con caídas más fuertes.`)),
  )
}

/** Los fondos mixtos y su peso en acciones. */
const MIXED: ReadonlyArray<[number, Candidate]> = [
  [20, { product: P.life20, scope: 'whole', about: 'Un 20 % en acciones de todo el mundo y el resto en bonos. Se reequilibra solo.' }],
  [40, { product: P.life40, scope: 'whole', about: 'Un 40 % en acciones de todo el mundo y el resto en bonos. Se reequilibra solo.' }],
  [60, { product: P.life60, scope: 'whole', about: 'Un 60 % en acciones de todo el mundo y el resto en bonos. Se reequilibra solo.' }],
  [80, { product: P.life80, scope: 'whole', childRefund: true, about: 'Un 80 % en acciones de todo el mundo y el resto en bonos. Se reequilibra solo.' }],
]
/** Por cada punto que se aleja de tu mezcla, y por tener que reequilibrar tú: criterio de Finax, como `PENALTY`. */
const MIX_GAP = 0.01
const REBALANCE_YOURSELF = 0.1
/** Dos fondos solo si el más pequeño recibe esto de una vez: para unos euros al mes, mejor uno solo. */
const TWO_FUNDS_MIN_CENTS = 10_000

/**
 * El fondo mixto, comparado con tus datos (2026-12-23): coste, dónde compras y lo lejos que queda de tu mezcla, contra
 * dos fondos indexados con tu proporción exacta (`companion`, los bonos). `null`: ninguno respeta tus criterios éticos.
 */
function mixedChoice(equityPct: number, choice: ChoiceContext, longHorizon: boolean, twoFunds: boolean): ProductPick | null {
  if (choice.ethical === true) return null
  const singles = MIXED.map(([pct, c]): Candidate => {
    const gap = Math.abs(pct - equityPct)
    return gap === 0 ? c : { ...c, drawback: { points: gap * MIX_GAP, text: `Lleva un ${pct} % en acciones; tu mezcla pide un ${equityPct} %.` } }
  })
  const bondsPct = 100 - equityPct
  const { monthlyCents, lumpCents } = choice.equity
  const amounts = { monthlyCents: monthlyCents + choice.bonds.monthlyCents, lumpCents: lumpCents + choice.bonds.lumpCents }
  const world = worldPick(choice, 'fund').main
  const bonds = bondPick(longHorizon, choice, 'fund').main
  // Si ya empezaste con los dos fondos, se sigue con ellos aunque vaya quedando menos por repartir.
  const has = (p: Product) => choice.held.some((h) => productNames(p).some((n) => h.name.toLowerCase().includes(n.toLowerCase())))
  const started = has(world) && has(bonds)
  const pair: Candidate[] =
    twoFunds && (started || Math.min(lumpCents, choice.bonds.lumpCents) >= TWO_FUNDS_MIN_CENTS)
      ? [{
          product: world,
          scope: 'developed',
          companion: { product: bonds, pct: bondsPct },
          drawback: { points: REBALANCE_YOURSELF, text: 'Son dos fondos: una vez al año tienes que mirar si siguen cerca de tu mezcla.' },
          about: 'Dos fondos indexados con tu proporción exacta.',
        }]
      : []
  return chosen([...singles, ...pair], { ...choice, equity: amounts }, 'equity', longHorizon ? 10 : 4)
}

const CORPORATE = (label: string, keywords: readonly string[]) =>
  pick(label, keywords, P.corpVanguard, 'En vez de un bono suelto, más de 3.600 bonos de empresas con buena calificación, en euros y con la comisión más baja de los tres.', o(P.euroCorp, 'Casi igual y más grande, por un poco más de comisión.'), o(P.corpX, 'Más de 4.000 bonos: el más repartido de los tres comparados junto al de iShares.'))

const PENSIONS = [o(P.pension, 'Acciones de todo el mundo con comisión baja.'), o(P.pensionAlt, 'También acciones de todo el mundo, algo más caro.'), o(P.pensionUs, 'Solo EE. UU.: igual de barato, pero menos repartido.')]

const TYPE_PICKS: Record<string, (c: PickContext) => TypePicks> = {
  /* Ahorro seguro */
  // Las ofertas que ya han acabado desaparecen solas (2026-12-24): su sitio lo ocupan Letras y monetario.
  'cuenta-deposito': (c) =>
    withRates(withoutExpired(only(
      P.openbank,
      `Paga bien sin pedir nómina, no tiene tope de saldo y la cubre el fondo de garantía español. Cuando acabe la oferta, vuelve a comparar.${c.minor ? ' Como eres menor, solo he comprobado que MyInvestor abre cuentas a menores, con un adulto como representante. Las otras, pregunta antes: si no, tendría que abrirlas un adulto a su nombre.' : ''}`,
      o(P.tradeRepublic, 'Paga más, pero con tope de saldo y solo hasta marzo. Una parte va a fondos de liquidez, que no cubre ningún fondo de garantía.'),
      o(P.myinvestorAccount, 'Paga algo menos y solo seis meses; útil si ya vas a invertir allí.'),
    ), c.choice?.asOf, [SAFE_LETRAS, CASH_FUND]), c.choice?.rates),
  letras: () =>
    only(
      P.letras12,
      'Sabes desde el principio cuánto cobras y se compran sin comisión en la web del Tesoro. Cada emisión tiene su propio ISIN.',
      o(P.letras6, 'Mejor si vas a necesitar el dinero en medio año.'),
      o(P.letras3, 'Para dinero que usarás muy pronto. Tendrás que renovar más veces.'),
    ),
  'fondo-monetario': () =>
    only(P.groupama, 'Deuda a muy corto plazo, grande, con muchos años de historia y comisión muy baja.', o(P.axaCash, 'Muy parecido y algo más barato.'), o(P.overnight, 'Sigue el interés de un día del euro. Es un ETF: sin traspaso.')),
  /* Renta fija */
  'bonos-estado': (c) =>
    c.longHorizon
      ? only(P.bono5, 'Paga un interés fijo cada año y no te ata a 10 o 30 años. Se compra sin comisión en la web del Tesoro; cada emisión tiene su propio ISIN.', o(P.bono3, 'Vence antes: menos sustos si tienes que vender.'), o(P.bono10, 'Fija el interés muchos años, pero su precio se mueve mucho más.'), o(P.euroGov, 'Muchos bonos de varios países en un ETF, en vez de uno solo.'))
      : only(P.bono3, 'Con tu plazo, mejor que venza pronto: si lo mantienes hasta el final, sabes lo que cobras. Se compra sin comisión en la web del Tesoro; cada emisión tiene su propio ISIN.', o(P.letras12, 'Si lo necesitas en un año.'), o(P.shortGovX, 'Muchos bonos a 1–3 años en un ETF, en vez de uno solo.')),
  'bonos-empresa': () => many(CORPORATE('', [])),
  'fondo-renta-fija': (c) => many(bondPick(c.longHorizon, c.choice, 'fund')),
  'bonos-inflacion': () =>
    only(P.inflation, 'Bonos de estados de la zona euro ligados a la inflación, con comisión muy baja.', o(P.inflationAmundi, 'La misma comisión y reinvierte los intereses; algo menos conocido.'), o(P.inflationX, 'El mismo tipo de bonos, más caro y más pequeño.')),
  'high-yield': () =>
    only(P.highYield, 'Reparte entre cientos de bonos en euros y cuesta mucho menos que el de iShares.', o(P.highYieldAmundi, 'El más barato, pero nuevo (2025) y todavía pequeño.'), o(P.highYieldIshares, 'Grande y con historia, pero el más caro de los tres.')),
  pagares: () => none('Ninguno: si la empresa no paga, lo pierdes todo, y un pagaré suelto no diversifica nada.', ...INSTEAD_SAFE),
  preferentes: () => none('Ninguna: son de las primeras en perder si hay problemas y no son para ahorradores.', o(P.corpVanguard, 'Miles de bonos normales de empresas con buena calificación.'), SHORT_BONDS, SAFE_LETRAS),
  crowdlending: () => none('Ninguna plataforma: los impagos son frecuentes y no hay fondo de garantía.', o(P.highYield, 'También presta a empresas con riesgo, pero repartido entre cientos.'), o(P.corpVanguard, 'Empresas más seguras.'), SHORT_BONDS),
  /* Fondos */
  'fondo-indexado': (c) =>
    many(
      { ...worldPick(c.choice, 'fund'), label: 'Todo el mundo' },
      pick('EE. UU.', ['estados unidos', 'ee. uu.', 'eeuu', 'sp500', 's&p 500', 'americano'], P.sp500Fund, 'Las 500 mayores de EE. UU. casi sin comisión. Es un solo país: el mundial ya lleva la mayor parte ahí.', o(P.us500Fund, 'El mismo índice, con más años de historia y algo más caro.'), o(P.sp500, 'El mismo índice en ETF, sin traspaso.')),
      pick('Países emergentes', ['emergentes'], P.emergingFund, 'Para añadir a un fondo mundial los países que no lleva, en una parte pequeña.', o(P.emergingFidelity, 'Algo más barato.'), o(P.emerging, 'Más empresas, pero es un ETF y no tiene traspaso.')),
    ),
  'fondo-activo': () =>
    only(
      P.fundsmith,
      'Pocas empresas de todo el mundo, de calidad y mantenidas muchos años. Aun así cuesta unas nueve veces más que el indexado que elegiría, y la mayoría de los fondos activos no bate a su índice.',
      o(P.seilern, 'Parecido: empresas de crecimiento de todo el mundo, aún más caro.'),
      o(P.magallanes, 'Gestora española que busca empresas europeas baratas. El más caro de los tres.'),
      o(P.fidelityWorld, 'La alternativa sin gestor: mucho más barata.'),
    ),
  'fondo-mixto': (c) => many(mixedFor(c)),
  'fondo-perfilado': (c) => many(mixedFor(c)),
  'fondo-sostenible': () =>
    only(P.sri, 'Un índice mundial que se queda con las empresas mejor valoradas en criterios sostenibles, grande y barato.', o(P.sriAmundi, 'Algo más barato, con un filtro de emisiones más duro.'), o(P.sriUbs, 'Muy parecido, un poco más caro.')),
  'fondo-garantizado': () => none('Ninguno: la garantía la pagas tú, con comisiones que se comen buena parte de lo que dan.', ...INSTEAD_SAFE),
  'fondo-vencimiento': (c) =>
    c.longHorizon
      ? only(P.ibonds2029, 'Cientos de bonos de empresas en euros que vencen en 2029: en diciembre de ese año te devuelve el dinero. De los tres, el que más tarda, que es lo que pide tu plazo.', o(P.ibonds2028, 'Lo mismo, si lo necesitas a partir de diciembre de 2028.'), o(P.ibonds2027, 'Lo mismo, si lo necesitas a partir de diciembre de 2027.'))
      : only(P.ibonds2028, 'Cientos de bonos de empresas en euros que vencen en 2028: en diciembre de ese año te devuelve el dinero. Solo encaja si lo necesitas a partir de esa fecha.', o(P.ibonds2027, 'Si lo necesitas un año antes.'), o(P.ibonds2029, 'Si puedes esperar un año más.')),
  'cartera-gestionada': () =>
    only(P.myinvestor, 'Es de las más baratas en las comparativas y deja empezar con poco. Comprueba la comisión total en su web.', o(P.indexa, 'La más conocida en España. Pide más dinero para empezar.'), o(P.finizens, 'También reparte con fondos indexados; compara su comisión para tu importe.'), o(P.fidelityWorld, 'Hacerlo tú con un solo fondo: lo más barato.')),
  'fondo-retorno-absoluto': () => none('Ninguno: cobran comisiones altas y es difícil saber de antemano cuál cumplirá.', SHORT_BONDS, o(P.life20, 'Casi todo bonos y un 20 % en acciones.'), CASH_FUND),
  'capital-riesgo': () =>
    only(
      P.privateEquity,
      'Los fondos de capital riesgo de verdad bloquean tu dinero muchos años. Este ETF compra las empresas cotizadas que se dedican a eso y puedes venderlo cualquier día. Es caro y se mueve mucho.',
      o(P.threeI, 'Empresa británica de capital riesgo. Depende mucho de una sola inversión.'),
      o(P.partners, 'Gestora suiza que invierte en empresas no cotizadas de todo el mundo.'),
    ),
  /* ETF */
  etf: (c) => (c.choice ? many(worldPick(c.choice, 'etf')) :
    only(
      P.allWorld,
      'Más de 3.500 empresas de países desarrollados y emergentes en un solo ETF, muy grande y barato. Con uno basta.',
      o(P.acwi, 'Casi lo mismo y algo más barato, con menos empresas.'),
      o(P.invescoWorld, 'El mismo índice que el de Vanguard, más nuevo y con menos dinero dentro.'),
      o(P.coreWorld, 'El más grande, pero sin países emergentes y más caro.'),
    )),
  'etf-region': () =>
    many(
      pick('EE. UU. (S&P 500)', ['estados unidos', 'ee. uu.', 'eeuu', 's&p 500', 'sp500', 'americano'], P.sp500, 'Las 500 mayores, en uno de los ETF más grandes y baratos.', o(P.sp500Vanguard, 'Mismo índice y misma comisión: elige el que tenga tu plataforma.'), o(P.sp500Fund, 'El mismo índice en fondo: con traspaso sin impuestos.')),
      pick('EE. UU. (Nasdaq 100)', ['nasdaq'], P.nasdaqX, 'Las 100 mayores del Nasdaq, sobre todo tecnología, con la comisión más baja de los tres.', o(P.nasdaq, 'Mismo índice, más grande y más caro.'), o(P.nasdaqInvesco, 'Mismo índice y misma comisión que el de iShares.')),
      pick('Europa', ['europa', 'europeo', 'europeas'], P.europe, 'Unas 600 empresas de toda Europa por muy poca comisión.', o(P.europeCore, 'Unas 400 empresas, muy grande y algo más caro.'), o(P.europeX, 'El mismo índice que el elegido, más caro.')),
      pick('Zona euro', ['zona euro', 'euro stoxx', 'eurozona'], P.eurozone, 'Las 50 mayores de la zona euro, con la comisión más baja de las comparadas.', o(P.eurozoneCore, 'Mismo índice, una centésima más caro.'), o(P.europe, 'Más repartido: 600 empresas, también de fuera del euro.')),
      pick('España', ['espana', 'ibex', 'espanol', 'espanola'], P.spain, 'El IBEX 35 completo, reinvirtiendo los dividendos. Son solo 35 empresas y pesan mucho los bancos.', o(P.spainBbva, 'Mismo índice, paga dividendos y cuesta más.'), o(P.eurozone, 'Más repartido: incluye las mayores españolas y el resto del euro.')),
      pick('Alemania', ['alemania', 'dax', 'aleman'], P.germany, 'Las 40 del DAX por muy poca comisión y reinvirtiendo los dividendos.', o(P.germanyAmundi, 'Una centésima más barato, pero paga dividendos y tributas cada año.'), o(P.germanyCore, 'El más grande, casi el doble de caro.')),
      pick('Reino Unido', ['reino unido', 'inglaterra', 'ftse 100', 'britanico'], P.ukCore, 'Las 100 mayores de Londres, grande y con la comisión más baja de las comparadas.', o(P.uk, 'Mismo índice, un poco más caro.'), o(P.europe, 'Toda Europa, Reino Unido incluido.')),
      pick('Japón', ['japon', 'nikkei', 'japones', 'japonesas'], P.japan, 'Más de 900 empresas japonesas, muchas más que el Nikkei 225.', o(P.japanVanguard, 'Algo más barato, con unas 440 empresas.'), o(P.japanX, 'Misma comisión, solo las 170 más grandes.')),
      pick('China', ['china', 'chinas', 'chino'], P.china, 'Cientos de empresas chinas en un solo ETF. Mucho riesgo político.', o(P.chinaHsbc, 'Mismo índice y misma comisión, más pequeño.'), o(P.emerging, 'China y el resto de emergentes: menos riesgo de un solo país.')),
      pick('India', ['india', 'indias'], P.indiaX, 'Grandes y medianas empresas indias por mucha menos comisión que los demás. Copia el índice mediante un acuerdo con bancos (swap), no comprando las acciones.', o(P.india, 'Compra las acciones de verdad y es más grande, pero cuesta más del triple.'), o(P.emerging, 'India y el resto de emergentes.')),
      pick('Países emergentes', ['emergentes'], P.emerging, 'Casi 3.000 empresas de todos los países emergentes a la vez: mejor que elegir uno.', o(P.emergingVanguard, 'Algo más barato, con menos empresas.'), o(P.emergingX, 'Misma comisión, sin empresas pequeñas.')),
    ),
  'etf-sector': () =>
    many(
      pick('Tecnología', ['tecnologia', 'tecnologico'], P.tech, 'La tecnología de todos los países desarrollados. Ojo: un índice mundial ya lleva mucha.', o(P.techSpdr, 'Las mismas empresas, algo más caro.'), o(P.microsoft, 'Si prefieres una sola empresa del sector.')),
      pick('Salud', ['salud', 'farmaceuticas', 'sanidad'], P.health, 'Farmacéuticas, seguros y equipos médicos de todo el mundo.', o(P.healthSpdr, 'Las mismas empresas, algo más caro.'), o(P.jnj, 'Si prefieres una sola empresa del sector.')),
      pick('Energía', ['energia', 'petroleras'], P.energySector, 'Las grandes petroleras y gasistas del mundo.', o(P.energySpdr, 'Las mismas empresas, algo más caro.'), o(P.shell, 'Si prefieres una sola empresa del sector.')),
      pick('Bancos y finanzas', ['financiero', 'finanzas', 'aseguradoras'], P.financials, 'Bancos y aseguradoras de todo el mundo, más repartido que solo los bancos europeos.', o(P.financialsSpdr, 'Las mismas empresas, algo más caro.'), o(P.jpm, 'Si prefieres una sola empresa: el mayor banco de EE. UU.')),
      pick('Bancos europeos', ['bancos', 'banca'], P.banks600, 'Más de 60 bancos de toda Europa en un ETF grande. Muy concentrado: en 2008 se hundieron.', o(P.euroBanks, 'Solo la zona euro: menos bancos.'), o(P.santander, 'Si prefieres un solo banco.')),
      pick('Consumo básico', ['consumo basico', 'alimentacion'], P.staples, 'Comida, higiene y supermercados: suele moverse menos que el resto.', o(P.staplesSpdr, 'Las mismas empresas, algo más caro.'), o(P.nestle, 'Si prefieres una sola empresa del sector.')),
      pick('Consumo no básico', ['consumo discrecional', 'lujo', 'coches'], P.discretionary, 'Tiendas, coches y ocio de todo el mundo.', o(P.discretionarySpdr, 'Las mismas empresas, más caro y pequeño.'), o(P.inditex, 'Si prefieres una sola empresa del sector.')),
      pick('Industria', ['industria', 'industrial', 'industriales'], P.industrials, 'Maquinaria, aviación y transporte de todo el mundo.', o(P.industrialsSpdr, 'Las mismas empresas, algo más caro.'), o(P.siemens, 'Si prefieres una sola empresa del sector.')),
      pick('Electricidad y agua', ['electricas', 'utilities', 'agua'], P.utilities, 'Eléctricas y aguas de países desarrollados.', o(P.utilitiesSpdr, 'Las mismas empresas, algo más caro.'), o(P.iberdrola, 'Si prefieres una sola empresa del sector.')),
      pick('Comunicación', ['telecomunicaciones', 'comunicacion'], P.communication, 'Internet, medios y telecos de todo el mundo.', o(P.communicationSpdr, 'Las mismas empresas, más caro y pequeño.'), o(P.alphabet, 'Si prefieres una sola empresa del sector.')),
      pick('Materiales', ['materiales', 'mineras', 'quimicas'], P.materials, 'Mineras y químicas de todo el mundo.', o(P.materialsSpdr, 'Las mismas empresas, algo más caro.'), o(P.linde, 'Si prefieres una sola empresa del sector.')),
    ),
  'etf-tematico': () =>
    many(
      pick('Inteligencia artificial', ['inteligencia artificial', 'ia'], P.ai, 'Unas 100 empresas, en un ETF grande y con la comisión más baja de los tres.', o(P.aiWisdom, 'Unas 60 empresas, algo más caro.'), o(P.aiLg, 'Unas 55 empresas, el más caro de los tres.'), o(P.microsoft, 'Si prefieres una sola empresa.')),
      pick('Semiconductores', ['semiconductores', 'chips'], P.semis, 'Las 25 principales de chips, en un ETF grande. Muy concentrado.', o(P.semisIshares, 'Misma comisión y más de 250 empresas: más repartido.'), o(P.asml, 'Una sola empresa: fabrica las máquinas con las que se hacen los chips.'), o(P.tsmc, 'Una sola empresa: el mayor fabricante de chips por encargo, en Taiwán.')),
      pick('Computación cuántica', ['cuantica', 'cuantico', 'quantum'], P.quantum, 'Uno de los pocos dedicados a esto. Solo unas 30 empresas y poca historia: existe desde 2025.', o(P.quantumWisdom, 'Algo más barato y con más empresas, también de 2025.'), o(P.quantumIshares, 'Recién salido (diciembre de 2025) y pequeño.'), o(P.ibm, 'Una empresa grande que investiga en esto y vive de otros negocios.')),
      pick('Energía limpia', ['energia limpia', 'renovables', 'solar', 'eolica'], P.clean, 'Unas 100 empresas y muchos años de historia. Reparte dividendos y cayó mucho después de 2021.', o(P.cleanLg, 'Más barato, con unas 60 empresas.'), o(P.iberdrola, 'Una sola empresa: eléctrica con mucha renovable.'), o(P.vestas, 'Una sola empresa: fabrica molinos de viento. Muy movida.')),
      pick('Hidrógeno', ['hidrogeno'], P.hydrogen, 'Solo unas 30 empresas y bastante pequeño: de los más arriesgados.', o(P.hydrogenAmundi, 'Algo más barato y con más empresas, pero más pequeño.'), o(P.airLiquide, 'Una empresa de gases industriales que ya gana dinero y también hace hidrógeno.')),
      pick('Robótica', ['robotica', 'automatizacion', 'robots'], P.robotics, 'Más de 150 empresas de robótica y automatización.', o(P.robo, 'Unas 80 empresas y el doble de comisión.'), o(P.abb, 'Una sola empresa: automatización y electricidad.')),
      pick('Ciberseguridad', ['ciberseguridad'], P.cyber, 'Más de 100 empresas y la comisión más baja de los tres.', o(P.cyberWisdom, 'Solo 25 empresas, más especializado.'), o(P.cyberLg, 'El más grande, pero el más caro.'), o(P.paloAlto, 'Una sola empresa, de las mayores del sector.')),
      pick('Defensa', ['defensa', 'armamento'], P.defenseIshares, 'Casi 100 empresas de defensa y aviación y la comisión más baja de los tres.', o(P.defense, 'Más centrado en defensa pura, más caro.'), o(P.defenseGlobalX, 'Unas 50 empresas, más pequeño.'), o(P.rheinmetall, 'Una sola empresa alemana. Muy movida.')),
      pick('Envejecimiento', ['envejecimiento'], P.ageing, 'Más de 300 empresas que venden a una población que envejece: el más repartido de estos temas.', o(P.healthInnovation, 'Centrado en medicina e innovación.'), o(P.medtronic, 'Una sola empresa: marcapasos y otros aparatos médicos.')),
    ),
  'etf-factor': () =>
    many(
      pick('Empresas pequeñas', ['pequenas', 'small cap'], P.small, 'Más de 3.000 empresas pequeñas de países desarrollados.', o(P.smallX, 'Más barato, pero nuevo (2025) y pequeño.'), o(P.smallSpdr, 'Más empresas y más caro.')),
      pick('Valor', ['value', 'valor'], P.value, 'Empresas baratas respecto a lo que ganan, en un ETF grande.', o(P.valueX, 'La misma idea y la misma comisión.'), o(P.valueEurope, 'Solo empresas europeas.')),
      pick('Calidad', ['calidad', 'quality'], P.quality, 'Empresas rentables y con poca deuda.', o(P.qualityX, 'La misma idea y la misma comisión.'), o(P.qualityEurope, 'Solo empresas europeas.')),
      pick('Momento', ['momentum', 'momento'], P.momentum, 'Las que mejor van últimamente; cambia mucho de empresas.', o(P.momentumX, 'La misma idea y la misma comisión.'), o(P.momentumEurope, 'Solo empresas europeas.')),
      pick('Mínima volatilidad', ['volatilidad'], P.minVolX, 'Elige empresas para que el conjunto se mueva menos, por menos comisión que el de iShares.', o(P.minVol, 'La misma idea, algo más caro.'), o(P.minVolEurope, 'Solo empresas europeas.')),
      pick('Multifactor', ['multifactor'], P.multifactor, 'Varios factores a la vez con la comisión más baja de esta lista, aunque es pequeño.', o(P.multifactorHsbc, 'Más grande y algo más caro. Reparte dividendos.'), o(P.multifactorIshares, 'Más caro, con unas 320 empresas.')),
    ),
  'etf-dividendo': () =>
    many(
      pick('Todo el mundo', ['mundial', 'mundiales'], P.highDividend, 'Más de 2.000 empresas que reparten mucho dividendo. Al acumular, no tributas cada año.', o(P.dividendLeaders, 'Solo 100 empresas. Te paga el dividendo en la cuenta.'), o(P.dividendQuality, 'Unas 190 empresas con filtro de calidad. También reparte.')),
      pick('Aristócratas del dividendo', ['aristocratas'], P.aristocrats, 'Empresas que llevan años sin bajar el dividendo. Te lo paga en la cuenta y tributa.', o(P.euroDividend, 'La misma idea, solo en la zona euro y más barato.'), o(P.highDividend, 'Más repartido y barato, sin exigir tantos años.')),
      pick('Zona euro', ['europa', 'europeo', 'europeos', 'zona euro'], P.euroDividend, 'Empresas de la zona euro que llevan años sin bajar el dividendo.', o(P.euroDividendAcc, 'Reinvierte los dividendos, pero es pequeño.'), o(P.euroDividendIshares, 'Las 30 que más pagan; más caro.')),
      pick('Países emergentes', ['emergentes'], P.emDividendFidelity, 'Caro, aunque es el más barato de los tres, y pequeño: en casi todos los casos, mejor el mundial. Reinvierte los dividendos.', o(P.emDividend, 'Exige años sin bajar el dividendo.'), o(P.emDividendIshares, 'El más grande y el más caro.')),
    ),
  'etf-bonos': (c) =>
    many(
      c.longHorizon
        ? pick('Para tu plazo', [], P.globalBond, 'Más de 10.000 bonos de calidad de todo el mundo, con la divisa cubierta a euros.', o(P.globalBondIshares, 'Casi igual, algo más caro.'), o(P.globalBondAmundi, 'También parecido, pero más pequeño.'))
        : pick('Para tu plazo', [], P.shortGovX, 'Deuda de estados de la zona euro que vence en 1 a 3 años: se mueve muy poco.', o(P.shortGov, 'Lo mismo, más caro.'), o(P.ibonds2028, 'Bonos de empresas que vencen en diciembre de 2028.')),
      pick('Estados de la zona euro', ['gobiernos', 'estados'], P.euroGov, 'Deuda de los estados de la zona euro, con una comisión muy baja.', o(P.euroGovIshares, 'Misma comisión y mismo tipo de bonos.'), o(P.euroGovSpdr, 'Misma comisión, algo más pequeño.')),
      CORPORATE('Empresas en euros', ['empresas', 'corporativos']),
    ),
  'etf-apalancado': () => none('Ninguno: multiplican las caídas y pierden valor solos con el tiempo.', ...INSTEAD_GROW),
  'etf-inverso': () => none('Ninguno: apuestan a que la bolsa baje, y a la larga ha subido.', ...INSTEAD_GROW),
  /* Previsión */
  'plan-pensiones': () => only(P.pension, 'Invierte en acciones de todo el mundo con comisión baja. Solo compensa si ya pagas IRPF: si no, el fondo mundial hace lo mismo sin bloquear tu dinero.', ...PENSIONS.slice(1)),
  'plan-empleo': () => none('Aquí no se elige: es el que tenga tu empresa. Si ella aporta dinero, suele merecer la pena entrar. Si no tienes, queda el plan individual.', ...PENSIONS),
  pias: () => none('Ninguno: suelen llevar comisiones altas dentro de un seguro.', FUND_WORLD, ...INSTEAD_GROW.filter((x) => x !== FUND_WORLD)),
  sialp: () => none('Ninguno: lo que ahorras en impuestos se suele ir en comisiones o en un interés bajo.', FUND_WORLD, SAFE_LETRAS, o(P.life40, 'Término medio: un 40 % en acciones y el resto en bonos.')),
  'unit-linked': () => none('Ninguno: pagas la comisión del seguro además de la de los fondos.', FUND_WORLD, ...INSTEAD_GROW.filter((x) => x !== FUND_WORLD)),
  /* Empresas */
  acciones: () =>
    many(
      pick('Para ti, entre todas', [], P.berkshire, 'Si solo fueras a tener una empresa, es de las que más se parecen a una cartera: tiene seguros, trenes, energía y acciones de otras grandes. Sigue siendo una sola empresa y puede caer mucho.', o(P.microsoft, 'Programas, nube e IA: cobra suscripciones a empresas de todo el mundo.'), o(P.visa, 'Cobra una parte de cada pago con tarjeta y casi no necesita invertir.'), o(P.inditex, 'La mayor empresa española: Zara y otras marcas en casi todo el mundo.')),
      pick('España', ['espana', 'espanola', 'espanolas'], P.inditex, 'Vende en casi todo el mundo, así que depende menos de España que las demás.', o(P.iberdrola, 'Eléctrica con negocio en varios países y dividendo.'), o(P.bbva, 'Banco con mucho peso en México y Turquía: más riesgo.')),
      pick('Europa', ['europa', 'europea', 'europeas'], P.asml, 'La única que fabrica las máquinas para los chips más avanzados.', o(P.nestle, 'Alimentación: suele moverse menos.'), o(P.siemens, 'Industria, trenes y software en todo el mundo.')),
      pick('EE. UU.', ['estados unidos', 'ee. uu.', 'eeuu', 'americana', 'americanas'], P.berkshire, 'La más repartida por dentro de las grandes de allí.', o(P.microsoft, 'Programas, nube e IA para empresas.'), o(P.jnj, 'Salud: suele moverse menos que la tecnología.')),
      pick('Tecnología', ['tecnologia', 'tecnologica', 'tecnologicas'], P.microsoft, 'Varios negocios grandes con clientes que renuevan cada año.', o(P.apple, 'Muy rentable, pero depende mucho del iPhone.'), o(P.sap, 'Europea: programas para gestionar empresas.')),
      pick('Salud', ['salud', 'farmaceutica', 'farmaceuticas'], P.jnj, 'Medicamentos y material médico: no depende de un solo producto.', o(P.lilly, 'Crece mucho con sus fármacos para la obesidad, y su precio ya lo tiene en cuenta.'), o(P.novo, 'Danesa; depende mucho de la diabetes y la obesidad.')),
      pick('Bancos y pagos', ['bancos', 'banco', 'financiera', 'financieras'], P.visa, 'No presta dinero: sufre menos que un banco si hay impagos.', o(P.jpm, 'El mayor banco de EE. UU.'), o(P.santander, 'Banco español con negocio en Europa y América.')),
      pick('Energía', ['petrolera', 'petroleras', 'energia'], P.shell, 'Petróleo y gas en todo el mundo. Depende del precio del petróleo.', o(P.total, 'Parecida, con más electricidad y renovables.'), o(P.repsol, 'Española y más pequeña: más riesgo.')),
      pick('Electricidad y agua', ['electrica', 'electricas', 'agua'], P.iberdrola, 'Redes y renovables en varios países.', o(P.nextera, 'La gran eléctrica renovable de EE. UU.'), o(P.veolia, 'Agua y residuos en todo el mundo.'), o(P.endesa, 'Casi todo en España y Portugal.')),
      pick('Consumo básico', ['alimentacion', 'consumo basico'], P.pg, 'Higiene y limpieza que se compra también en crisis.', o(P.nestle, 'Comida y café en todo el mundo.'), o(P.walmart, 'La mayor cadena de supermercados del mundo.')),
      pick('Moda, lujo y tiendas', ['moda', 'lujo', 'ropa', 'tiendas'], P.inditex, 'Rentable y sin apenas deuda.', o(P.amazon, 'Tienda por internet y, sobre todo, la nube.'), o(P.lvmh, 'Lujo: sufre cuando la gente rica gasta menos.')),
      pick('Industria', ['industria', 'industrial', 'industriales'], P.siemens, 'Automatización, trenes y edificios: varios negocios.', o(P.airbus, 'Aviones: solo tiene un gran rival.'), o(P.honeywell, 'Aviación y automatización en EE. UU.')),
      pick('Comunicación', ['comunicacion', 'telecos', 'telecomunicaciones'], P.alphabet, 'Buscador, YouTube y la nube.', o(P.meta, 'Instagram, WhatsApp y Facebook: casi todo es publicidad.'), o(P.telekom, 'Telefonía en Alemania y EE. UU.: más tranquila.'), o(P.telefonica, 'Telefonía en España, Brasil y Alemania, con mucha deuda.')),
      pick('Materiales', ['materiales', 'minera', 'mineras', 'quimica', 'quimicas'], P.linde, 'Gases industriales con contratos largos: se mueve menos que una minera.', o(P.airLiquide, 'El gran rival francés, parecido.'), o(P.bhp, 'Minera: depende del precio del hierro y el cobre.')),
    ),
  'acciones-dividendo': () =>
    only(
      P.jnj,
      'Vende medicamentos y material médico en todo el mundo y lleva más de 60 años subiendo el dividendo. Nada asegura que siga.',
      o(P.pg, 'Higiene y limpieza; también muchas décadas subiéndolo.'),
      o(P.cocaCola, 'Bebidas en todo el mundo; también muchas décadas subiéndolo.'),
      o(P.iberdrola, 'La opción española: eléctrica con negocio en varios países.'),
    ),
  'acciones-crecimiento': () =>
    only(
      P.alphabet,
      'Gana dinero con varios negocios grandes (buscador, YouTube, la nube) y no con uno solo. Su precio puede caer a la mitad.',
      o(P.asml, 'Europea y sin rival en las máquinas para chips avanzados.'),
      o(P.amazon, 'La nube y la tienda por internet.'),
      o(P.nvidia, 'Líder en chips para IA: la que más depende de que la IA siga creciendo.'),
    ),
  'acciones-pequenas': () =>
    only(
      P.small,
      'Para ti, mejor más de 3.000 pequeñas a la vez: muchas desaparecen y hay poca información para saber cuáles.',
      o(P.viscofan, 'Si quieres una suelta, la que antes miraría: española, líder en envolturas para embutidos.'),
      o(P.vidrala, 'Española: envases de vidrio para alimentación y bebidas.'),
      o(P.cie, 'Española: piezas para coches. Depende de cuántos se fabriquen.'),
    ),
  /* Materias primas */
  oro: () => only(P.gold, 'Oro físico guardado en una cámara, de los más grandes y baratos.', o(P.goldAlt, 'Misma comisión y también enorme.'), o(P.goldAmundi, 'Misma comisión, más pequeño.')),
  plata: () => only(P.silver, 'Plata física, grande y con comisión baja. Se mueve bastante más que el oro.', o(P.silverInvesco, 'Una centésima más barato, más pequeño.'), o(P.silverWisdom, 'Más del doble de caro.')),
  energia: () =>
    many(
      pick('Petróleo', ['petroleo', 'brent'], P.brent, 'Sigue al Brent con futuros: renovarlos cada mes puede comerse la ganancia aunque el petróleo suba.', o(P.brentCheap, 'Más barato, pero muy pequeño: podría cerrar.'), o(P.energySector, 'Empresas petroleras en vez del barril: sin el coste de los futuros.')),
      pick('Gas natural', ['gas natural'], P.energySector, 'No elegiría ninguno que siga el precio del gas: renovar sus futuros cuesta demasiado. Las empresas del sector son la opción más razonable.', o(P.naturgy, 'Una sola empresa: gas y electricidad, sobre todo en España.'), o(P.shell, 'Una sola empresa: de las mayores en gas licuado.')),
    ),
  'metales-industriales': () => only(P.copper, 'El cobre es uno de los metales industriales más negociados. Va con futuros, que tienen un coste extra.', o(P.industrialMetals, 'Varios metales a la vez: más repartido.'), o(P.transitionMetals, 'Metales para baterías y renovables; más pequeño.'), o(P.bhp, 'Una empresa minera en vez del metal.')),
  agricolas: () => only(P.agriculture, 'Reparte entre varias cosechas en vez de apostar por una. Va con futuros, que tienen un coste extra.', o(P.grains, 'Solo cereales y soja; pequeño.'), o(P.commodities, 'Todas las materias primas a la vez: más repartido y barato.')),
  /* Inmobiliario */
  socimi: () => only(P.merlin, 'De las mayores de España, con oficinas, centros comerciales, naves y centros de datos. Depende mucho de los tipos de interés.', o(P.colonial, 'Oficinas en Madrid, Barcelona y París: menos variada.'), o(P.realty, 'De EE. UU.: miles de locales alquilados y dividendo cada mes.'), o(P.prologis, 'De EE. UU.: naves para logística en todo el mundo.'), o(P.urw, 'Centros comerciales en Europa y EE. UU., con mucha deuda.')),
  'fondo-inmobiliario': () => only(P.realEstate, 'Cientos de empresas inmobiliarias de países desarrollados por poca comisión.', o(P.realEstateAmundi, 'Mismo índice y misma comisión, más pequeño.'), o(P.realEstateVaneck, 'Solo 100 empresas y reparte dividendos.')),
  'crowdfunding-inmobiliario': () => none('Ninguna plataforma: concentras el dinero en un solo proyecto y no puedes salir.', o(P.realEstate, 'Cientos de empresas inmobiliarias y puedes vender cualquier día.'), o(P.realEstateVaneck, 'Parecido, con 100 empresas.'), o(P.merlin, 'Una sola empresa española con muchos edificios.')),
  'vivienda-alquiler': () => none('No puedo elegir un piso sin verlo, y exige mucho dinero en un solo sitio.', o(P.realEstate, 'Inmobiliario de todo el mundo con poco dinero.'), o(P.merlin, 'Una sola empresa española con muchos edificios.'), o(P.realty, 'De EE. UU.: miles de locales alquilados.')),
  /* Cripto */
  cripto: () => only(P.bitcoin, 'Es la más antigua y la más grande. No da rentas y ha caído más de un 70 % varias veces.', o(P.bitcoinIshares, 'Bitcoin desde un bróker normal, sin guardar claves.'), o(P.bitcoinEtp, 'Lo mismo, de otra casa y con la misma comisión.'), o(P.ethereum, 'La segunda más grande: más riesgo.')),
  'cripto-otras': () => only(P.ethereum, 'Si quieres una que no sea Bitcoin, es la más grande y la más usada. La mayoría de las demás acaba perdiendo casi todo su valor.', o(P.solana, 'Más nueva y con varias caídas de su red: más riesgo.'), o(P.xrp, 'Muy ligada a una sola empresa, Ripple.')),
  stablecoins: () => only(P.eurc, 'Si necesitas una, mejor en euros: no te expones al dólar. Para ahorrar es peor que una cuenta: no tiene fondo de garantía.', o(P.usdc, 'Más usada, pero en dólares: si el dólar baja, pierdes.'), o(P.eure, 'También en euros, mucho menos usada.')),
  'cripto-staking': () => none('Ninguna plataforma: varias han quebrado con el dinero de sus clientes dentro.', o(P.bitcoin, 'Si quieres cripto, sin prestarla a nadie.'), o(P.bitcoinIshares, 'Bitcoin desde un bróker normal.'), CASH_FUND),
  /* Complejos */
  cfd: () => none('Ninguno: la mayoría de los particulares pierde dinero.', ...INSTEAD_GROW),
  'futuros-opciones': () => none('Ninguno: puedes perder más de lo que pones.', ...INSTEAD_GROW),
  estructurados: () => none('Ninguno: son caros por dentro y difíciles de comparar.', ...INSTEAD_SAFE),
  'warrants-turbos': () => none('Ninguno: pueden valer cero en un momento.', ...INSTEAD_GROW),
}

const mixedFor = (c: PickContext): ProductPick => (c.choice && c.equityPct !== null ? mixedChoice(c.equityPct, c.choice, c.longHorizon, false) : null) ?? mixedPick(c)

export function picksForType(typeId: string, context: PickContext): TypePicks {
  const choose = TYPE_PICKS[typeId]
  if (!choose) throw new Error(`Falta guide/picks.ts para «${typeId}»`)
  return choose(context)
}

/* ------------------------------ con tu plan ------------------------------ */

type InvestStep = Extract<PlanStep, { kind: 'invest-long-term' | 'invest-for-goals' | 'invest-goal-money' | 'idle-money' }>
const isInvest = (s: PlanStep): s is InvestStep => s.kind === 'invest-long-term' || s.kind === 'invest-for-goals' || s.kind === 'invest-goal-money' || s.kind === 'idle-money'

function equityPctOf(mix: readonly MixPart[]): number | null {
  const of = (k: SleeveKey) => mix.filter((p) => p.key === k).reduce((t, p) => t + p.pct, 0)
  const total = of('global-equity') + of('bonds')
  return total > 0 ? Math.round((of('global-equity') / total) * 100) : null
}

export function pickContext(plan: AllocationPlan, profile: Pick<ReconciledProfile, 'horizon' | 'adult'>): PickContext {
  const step = plan.steps.filter(isInvest).find((s) => s.mix.length > 0)
  return { longHorizon: profile.horizon === 'long', equityPct: step ? equityPctOf(step.mix) : null, ...(profile.adult === false ? { minor: true } : {}), ...(plan.choice ? { choice: plan.choice } : {}) }
}

/** El producto de cada parte de la mezcla. En la parte arriesgada, lo menos concentrado que cabe en ella. */
export function sleevePick(key: SleeveKey, longHorizon: boolean, choice?: ChoiceContext): ProductPick {
  if (key === 'global-equity') return worldPick(choice)
  if (key === 'risky') return SMALL_CAP
  return bondPick(longHorizon, choice)
}

export interface MixPick {
  /** Las partes de la mezcla que cubre (dos, si un solo fondo mixto hace el reparto). */
  sleeves: SleeveKey[]
  label: string
  cents: number
  pick: ProductPick
}

/** Qué comprar para una mezcla: un producto por parte, o un solo fondo mixto si los importes son muy pequeños. */
export function mixPicks(mix: readonly MixPart[], longHorizon: boolean, oneFund = isSmallSplit(mix), choice?: ChoiceContext): MixPick[] {
  const parts = mix.filter((p) => p.cents > 0)
  const one = (p: MixPart): MixPick => ({ sleeves: [p.key], label: SLEEVES[p.key].label, cents: p.cents, pick: sleevePick(p.key, longHorizon, choice) })
  const diversified = parts.filter((p) => p.key !== 'risky')
  if (!oneFund || diversified.length < 2) return parts.map(one)
  const equityPct = equityPctOf(diversified)
  if (choice && equityPct !== null) {
    const best = mixedChoice(equityPct, choice, longHorizon, true)
    // Ganan dos fondos (o pides criterios éticos, que ninguno mixto cumple): cada parte, el suyo.
    if (!best) return parts.map(one)
    if (best.companion) {
      const [pair, ...rest] = best.fit!.compared
      const single = rest.find((c) => !c.companion)
      const whole = (cents: number) => `${Math.round(cents / 100)} €`
      const why = single ? `Dos fondos salen mejor que uno mixto con tus importes: unos ${whole(pair.cost.totalCents)} entre los dos frente a ${whole(single.cost.totalCents)} de ${shortName(single.product)} en ${pair.cost.years} años, y con tu proporción exacta. A cambio, una vez al año mira si siguen cerca de tu mezcla.` : null
      return parts.map((p) => {
        if (p.key === 'risky') return one(p)
        const chosenOne = p.key === 'bonds' ? bondPick(longHorizon, choice, 'fund') : worldPick(choice, 'fund')
        return { ...one(p), pick: why && p.key === 'global-equity' && chosenOne.fit ? { ...chosenOne, fit: { ...chosenOne.fit, reasons: [why, ...chosenOne.fit.reasons] } } : chosenOne }
      })
    }
    return [{ sleeves: diversified.map((p) => p.key), label: 'Un solo fondo mixto', cents: diversified.reduce((t, p) => t + p.cents, 0), pick: best }, ...parts.filter((p) => p.key === 'risky').map(one)]
  }
  return [
    { sleeves: diversified.map((p) => p.key), label: 'Un solo fondo mixto', cents: diversified.reduce((t, p) => t + p.cents, 0), pick: mixedPick({ equityPct }) },
    ...parts.filter((p) => p.key === 'risky').map(one),
  ]
}

/** Hasta este dinero de una vez, se sigue al fondo mixto de cada mes: no tiene sentido abrir otros dos fondos para tan poco. */
export const ONE_FUND_MAX_LUMP_CENTS = 300_000

/** Lo de cada mes es tan pequeño que va a un solo fondo mixto: entonces, todo el plan al mismo. */
function usesOneFund(plan: Pick<AllocationPlan, 'steps'>): boolean {
  return plan.steps.some((s) => (s.kind === 'invest-long-term' || s.kind === 'invest-for-goals') && isSmallSplit(s.mix))
}

/** Con importes pequeños, los productos de cada parte por separado porque salen mejor que un fondo mixto. */
export const splitsSmall = (picks: readonly MixPick[]): boolean => picks.some((p) => p.sleeves.length === 1 && p.sleeves[0] === 'bonds') && picks.some((p) => p.sleeves.length === 1 && p.sleeves[0] === 'global-equity')

/** Lo que compraría con un paso del plan; vacío si el paso no invierte. */
export function stepPicks(step: PlanStep, plan: Pick<AllocationPlan, 'steps' | 'choice' | 'generic'>): MixPick[] {
  if (plan.generic) return []
  if (!isInvest(step) || (step.kind === 'idle-money' && step.safe)) return []
  const mix = step.kind === 'idle-money' && step.boost ? step.boost.mix : step.mix
  const small = mix.reduce((t, p) => t + p.cents, 0) <= ONE_FUND_MAX_LUMP_CENTS
  return mixPicks(mix, step.mediumHorizon !== true, isSmallSplit(mix) || (small && usesOneFund(plan)), plan.choice)
}

/* ------------------------------ textos y fechas ------------------------------ */

const pctLabel = (n: number) => `${String(n).replace('.', ',')} %`

/** «Fondo · ISIN IE00… · 0,12 % al año» */
export function productFacts(p: Product): string {
  return [
    p.kind,
    ...(p.isin ? [`ISIN ${p.isin}`] : []),
    ...(p.code ? [`código ${p.code}`] : []),
    ...(p.feePct !== undefined ? [`${pctLabel(p.feePct)} al año`] : []),
    ...(p.offer ? [p.offer] : []),
  ].join(' · ')
}

/** Todos los productos que propone una elección: el principal, el que lo completa y las otras opciones. */
export const pickProducts = (p: ProductPick): Product[] => [p.main, ...(p.companion ? [p.companion.product] : []), ...p.alternatives.map((a) => a.product)]

/** El motivo entero, para el chat: qué es, por qué con tus datos y dónde. */
export const fullWhy = (p: ProductPick): string => (p.fit ? [p.why, ...p.fit.reasons, p.fit.where].join(' ') : p.why)

/** «X (ficha)» o, con dos fondos, «90 % X (ficha) y 10 % Y (ficha)». */
export function productLine(p: ProductPick): string {
  const one = (x: Product) => `${x.name} (${productFacts(x)})`
  return p.companion ? `${100 - p.companion.pct} % ${one(p.main)} y ${p.companion.pct} % ${one(p.companion.product)}` : one(p.main)
}

export const PICKS_NOTICE = 'Elegido con reglas fijas (coste, diversificación, tamaño y tu plazo), no por lo que vaya a subir: eso no lo sabe nadie. Puede perder valor.'

/** Las empresas no se pueden elegir por comisión ni tamaño de fondo: es una opinión, y se dice. */
export const COMPANY_NOTICE = 'Las empresas están elegidas por tener un negocio grande y conocido, varios ingresos e historia. Es una opinión, no un cálculo: no se ha mirado si hoy están caras ni se sabe si subirán. Una sola empresa puede hundirse.'

/** Cuándo se comprobaron los datos, y si ya toca volver a mirarlos. */
export const checkedOn = (products: readonly Product[]): string => (products.some((p) => p.offer) ? OFFERS_CHECKED : PICKS_CHECKED)
export function picksDateNote(today: string, products: readonly Product[]): { text: string; stale: boolean } {
  const checked = checkedOn(products)
  const days = Math.floor((Date.parse(today) - Date.parse(checked)) / 86_400_000)
  const stale = days > (products.some((p) => p.offer) ? STALE_OFFER_DAYS : STALE_DAYS)
  const date = checked.split('-').reverse().map(Number).join('/')
  return { stale, text: stale ? `Datos del ${date}: pueden haber cambiado. Compruébalos antes de decidir.` : `Datos comprobados el ${date}.` }
}

/* ---------------------------- nombres en un texto ---------------------------- */

/** El que se usa al hablar: sin «UCITS ETF Acc» ni la clase. */
export const shortName = (p: Product): string => p.name.replace(/ (?:UCITS ETF|Index Fund|Fund|ETC)\b.*$/, '').replace(/ \(clase [AB]\)$/, '')

/** El nombre completo, el corto, el ISIN y el código. */
export function productNames(p: Product): string[] {
  return [...new Set([p.name, shortName(p), ...(p.alias ? [p.alias] : []), ...(p.isin ? [p.isin] : []), ...(p.code ? [p.code] : [])])]
}

const NAME_INDEX = ALL_PRODUCTS.flatMap((product) => productNames(product).map((name) => ({ name, product }))).sort((a, b) => b.name.length - a.name.length)
const BY_NAME = new Map<string, Product>()
for (const n of NAME_INDEX) if (!BY_NAME.has(n.name.toLowerCase())) BY_NAME.set(n.name.toLowerCase(), n.product)
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const NAMES_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...BY_NAME.keys()].map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'giu')

/** Cambia cada producto del catálogo que nombra un texto por lo que devuelva `replace`. */
export function replaceProducts(text: string, replace: (p: Product) => string): string {
  return text.replace(NAMES_RE, (m) => {
    const product = BY_NAME.get(m.toLowerCase())
    return product ? replace(product) : m
  })
}
