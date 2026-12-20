export enum InvestmentType{
    CRYPTO = 'CRYPTO',
    STOCK = 'STOCK',
    CDT = 'CDT',
    REAL_STATE =  'REAL_ESTATE',
    LOAN = 'LOAN'

}
export enum InvestmentHorizon{
    SHORT = 'SHORT',
    MEDIUM = 'MEDIUM',
    LONG = 'LONG'
}
export enum TransactionType {
    BUY = 'BUY',
    SHELL = 'SELL',
}

export interface CreateInvestmentInterface {
    name: string,
    type: InvestmentType,
    horizon: InvestmentHorizon,
    goal: number
}
export interface CreateMovementInvestmentInterface {
    movementId: string
    type:  TransactionType
}
export interface CreateInvestmentCategoryVariable{
    symbol?: string
    quantity?: number
}
export interface CreateInvestmentCategoryFixed {
    name: string,
    feePaied: number,
    fee: number,
    interest: number
}
export interface OrchestadorInvestmentInterface {
    type: InvestmentType
    createInvestment: CreateInvestmentInterface
    createMovementInvestment: CreateMovementInvestmentInterface
    createInvestmentCategoryVariable?: CreateInvestmentCategoryVariable
    createInvestmentCategoryFixed?: CreateInvestmentCategoryFixed
}

export interface InvestmentCategoryFixedResponse {
    id: string;
    userId: string;
    name: string | null;
    feePaied: number;
    fee: number;
    interest: number | string | null;
    valueFee: number | string | null;
    createdAt: string | Date;
    updatedAt?: string | Date;
}

export interface InvestmentCategoryVariableResponse {
    id: string;
    userId: string;
    symbol: string;
    quantity: number | string | null;
    totalAmount: number
    createdAt: string | Date;
    updateAt?: string | Date;
}

export interface InvestmentMovementJoinResponse {
    id: string;
    investmentAccountId: string;
    movementId: string;
    type: string;
    transactionDate: string | Date;
    updateAt: string | Date;
    movement: Array<{
        id: string;
        amount: number | string | null;
        isPay: boolean;
        typeMovement: string;
        date: string | Date;
        name?: string | null;
        description?: string | null;
    }> | {
        id: string;
        amount: number | string | null;
        isPay: boolean;
        typeMovement: string;
        date: string | Date;
        name?: string | null;
        description?: string | null;
    } | null;
}

export interface MarketPriceResponse {
    ticker: string;
    currentPrice: number | string | null;
}

export interface InvestmentPortfolioSummary {
    currency: string;
    investedAmount: number;
    currentValue: number;
    profit: number;
}

export interface GetInvestmentAccountsResponse {
    id: string;
    userId: string;
    name: string;
    category: 'FIXED' | 'VARIABLE' | string;
    categorieFixedId: string | null;
    categorieVariableId: string | null;
    type: InvestmentType;
    ticker: string;
    horizon: InvestmentHorizon;
    goal: number | string | null;
    benefit: number | string | null;
    createdAt: string | Date;
    movements?: InvestmentMovementJoinResponse[];
}

export interface GetInvestmentResponse extends GetInvestmentAccountsResponse {
    investmentCategorieFixed?: InvestmentCategoryFixedResponse | null;
    investmentCategorieVariable?: InvestmentCategoryVariableResponse | null;
    movements?: InvestmentMovementJoinResponse[];
}