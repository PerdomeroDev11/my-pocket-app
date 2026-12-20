import { InvestmentCategory, InvestmentHorizon, InvestmentType, TransactionType } from "@generated/prisma/enums";
import { Decimal } from "@prisma/client/runtime/index-browser";

export type DecimalLike = Decimal | number | string | null;

export type InvestmentAccountResponse = {
    id: string;
    userId: string;
    name: string;
    category: InvestmentCategory;
    categorieFixedId: string | null;
    categorieVariableId: string | null;
    type: InvestmentType;
    ticker: string;
    horizon: InvestmentHorizon;
    goal: DecimalLike;
    benefit: DecimalLike;
    createdAt: Date;
};

export type InvestmentCategoryVariableResponse = {
    id: string;
    userId: string;
    symbol: string;
    quantity: DecimalLike;
    createdAt: Date;
    updateAt: Date;
    totalAmount: Decimal
};

export type InvestmentCategoryFixedResponse = {
    id: string;
    userId: string;
    name: string;
    feePaied: number;
    fee: number;
    interest: DecimalLike;
    valueFee: DecimalLike;
    createdAt: Date;
};

export type InvestmentMovementResponse = {
    id: string;
    investmentAccountId: string;
    movementId: string;
    type: TransactionType;
    transactionDate: Date;
    updateAt: Date;
};

export type FindInvestmentResponse = InvestmentAccountResponse & {
    categorieFixedId: string | null;
    categorieVariableId: string | null;
};

export type FindAllMovementsInvestmentResponse = InvestmentMovementResponse;

