import { PrismaService } from "@/prisma-config/prisma.service";
import { 
    BadRequestException, 
    ForbiddenException, 
    forwardRef, 
    Inject, Injectable, 
    NotFoundException 
} from "@nestjs/common";
import Redis from "ioredis";
import { 
    CreateInvestementAccountDto, 
    CreateInvestmentCategoryFixedDto, 
    CreateMovementInvestmentDto, 
    OrchestratorInvestmentDto, 
    SellVariableDto
} from "./dto/create-investment.dto";
import {
    FindAllMovementsInvestmentResponse,
    FindInvestmentResponse,
    InvestmentAccountResponse,
    InvestmentCategoryFixedResponse,
    InvestmentCategoryVariableResponse,
    InvestmentMovementResponse,
} from "./entity/invesment-find-entity";
import { StockPricesService } from "@/apis/stock-prices/stock-prices.service";
import { Prisma } from "@generated/prisma/client";
import { InvestmentCategory, InvestmentType, } from "@generated/prisma/enums";
import { Decimal } from "@prisma/client/runtime/index-browser";
import { MovementWithCategory } from "../movements/entity/return.movements";
import { Cron, CronExpression } from "@nestjs/schedule";
import { MovementsService } from "../movements/movements.service";
import { CreateMovementsDto } from "../movements/dto/create-movements.dto";

@Injectable()
export class  InvestmentsService {
    private readonly cacheInvestment = `investment:`
    private readonly cacheMovementInvestment= `movementInvestment:`
    private readonly cacheCategoriesVariable = 'investmentCategoriesVariable:'
    private readonly cacheCategoriesFixed = `investmentCategoriesFixed:`
    constructor(
        private readonly prisma: PrismaService,
        @Inject("REDIS_CLIENT") private readonly redis: Redis,
        private readonly stockPriceService: StockPricesService,
        @Inject(forwardRef(() => MovementsService))
        private readonly movementsService : MovementsService
    ){}
    async orchestratorInvestment(dto: OrchestratorInvestmentDto , userId: string){
        try{
            let categoryFixedId:string | null =  null
            let categoryVariableId: string | null = null

            if(dto.type === InvestmentType.CRYPTO){
                const searchResultCoins = await this.stockPriceService.searchAsset(dto.createInvestment.name)
                const coin = searchResultCoins[0]
                if(!coin) throw new BadRequestException("The symbol is not valid")

                const ticker = coin.symbol.toUpperCase()
                const responseCategoryVariable = await this.createInvestmentVariable(ticker, userId)
                categoryVariableId = responseCategoryVariable.id
            }
            else if(dto.type === InvestmentType.STOCK){
                const searchResults = await this.stockPriceService.searchStocks(dto.createInvestment.name)
                const stock = searchResults[0]
                if(!stock) throw new BadRequestException("The symbol is not valid")

                const ticker = stock.symbol.toUpperCase()
                const responseCategoryVariable = await this.createInvestmentVariable(ticker, userId)
                categoryVariableId = responseCategoryVariable.id
            }
            else if(
                dto.type === InvestmentType.CDT || 
                dto.type === InvestmentType.LOAN || 
                dto.type === InvestmentType.REAL_ESTATE
            ){
                const responseCategoryFixed = await this.createInvestmentFixed(
                    dto.createInvestmentCategoryFixed!,
                    userId
                )
                categoryFixedId = responseCategoryFixed.id
            }
            const responseCreateInvestment = await this.createInvestmentAccount(
                dto.createInvestment, 
                userId,
                categoryFixedId,
                categoryVariableId
            )
            await this.createMovementInvestment(
                dto.createMovementInvestment,
                userId,
                categoryFixedId,
                categoryVariableId,
                responseCreateInvestment.id
            )

        }catch(err){
            console.error('There was an error in orchestrating investments.', err)
            throw err
        }
    }
    async findInvestment(userId: string): Promise<FindInvestmentResponse[]> {
        await this.refreshVariableInvestmentBenefits(userId);
        await this.refreshInvestmentFixedBenefits(userId);

        const findInvestment = await this.prisma.investmentAccounts.findMany({
            where:{ userId},
            include:{
                movements:{
                    include:{movement: true}
                }
            }
        })
        if(!findInvestment) throw new BadRequestException('you need it an investment')
        await this.redis.set(`${this.cacheInvestment}${userId}` , JSON.stringify(findInvestment))
        console.log('findInvestment: ', findInvestment)
        return findInvestment
    }
    async findAllMovementsInvestment(investmentId: string,userId: string): Promise<FindAllMovementsInvestmentResponse[]>{
        
        const getAllMovementsInvestment = await this.prisma.movementsInvestmentAccounts.findMany({
            where:{investmentAccountId: investmentId },
            include:{
                movement: true
            }
        })
        return getAllMovementsInvestment
    }
    async updateFeePaied (
        id: string,
        fee: number,
        userId: string
    ){
        if (!Number.isInteger(fee) || Math.abs(fee) !== 1) {
            throw new BadRequestException("Fee adjustment must be exactly 1 installment.")
        }

        const fixedCategory = await this.prisma.investmentCategorieFixed.findFirst({
            where:{ id, userId },
            select:{ feePaied: true, fee: true }
        })
        if (!fixedCategory) throw new BadRequestException("The fixed investment fee was not found.")

        const nextPaid = fixedCategory.feePaied + fee
        if (nextPaid < 0) {
            throw new BadRequestException("There are no paid installments to revert.")
        }
        if (nextPaid > fixedCategory.fee) {
            throw new BadRequestException("You have already paid all the installments.")
        }

        const updated = await this.prisma.investmentCategorieFixed.update({
            where:{ id, userId },
            data:{ feePaied: nextPaid },
            select:{ id: true, feePaied: true }
        })

        await this.refreshInvestmentFixedBenefits(userId)
        await this.invalidCache(userId)
        return updated
    }
    async sellVariables(
        dto: SellVariableDto, 
        userId: string, 
        categoryVariableId: string
    ){
        const amountTotal = await this.verifySale(dto, categoryVariableId, userId)
        const quantitySell = await this.convertAmountToQuantity(dto.symbol, dto.amountSold, userId)
        await this.prisma.investmentCategorieVariable.update({
            where:{id: categoryVariableId , userId},
            data:{
                totalAmount:{decrement: amountTotal},
                quantity:{decrement: quantitySell}
            }
        })
        const lastPageId = await this.prisma.financialPages.findFirstOrThrow({
            where:{userId},
            orderBy:{createdAt: 'desc'},
            select: {id: true}
        })
        let categoryId: string | null = null
        const category = await this.prisma.categories.findFirst({
            where:{userId , name: 'INCOMES'},
            select:{id: true}
        })
        if(!category) {
            const newCategory = await this.prisma.categories.create({
                data:{
                    name: 'INCOMES',
                    isRecurrent: false,
                    userId: userId
                },
                select:{
                    id: true
                }
            })
            categoryId = newCategory.id
        }else{
            categoryId = category.id
        }
        const createMovementDto:CreateMovementsDto = {
            name: `Sale of ${dto.symbol}`,
            description: 'Sale of investment variable',
            amount: dto.amountSold,
            date: new Date().toISOString(),
            isPay: true,
            typeMovement: 'INCOME',
            institutionFinancialId: null,
        }
        await this.movementsService.createMovement(
            createMovementDto,
            categoryId,
            lastPageId.id,
            userId
        )
        
    }
   
    async findRelationInvestmentAndMovement(
        movementId: string,
        userId: string,
    ){
        const relation = await this.prisma.movementsInvestmentAccounts.findFirst({
            where:{
                movementId: movementId
            },
            select: {
                investmentAccount: { select: { userId: true } },
            },
        })
        return {
            exists: Boolean(relation),
            owned: relation?.investmentAccount.userId === userId,
        }
    }

    async findAllMarketPrice(userId: string){
        await this.refreshVariableInvestmentBenefits(userId);
        await this.refreshInvestmentFixedBenefits(userId);

        const variableAccounts = await this.prisma.investmentAccounts.findMany({
            where: {
                userId,
                category: InvestmentCategory.VARIABLE,
            },
            select: { ticker: true },
        });

        const uniqueTickers = Array.from(new Set(
            variableAccounts
                .map(account => account.ticker?.trim().toUpperCase())
                .filter((ticker): ticker is string => Boolean(ticker)),
        ));

        return await this.prisma.marketPrice.findMany({
            where: {
                ticker: { in: uniqueTickers },
            },
            select: {
                currentPrice: true,
                ticker: true,
            },
        });
    }

    async getInvestmentPortfolioSummary(userId: string): Promise<{
        currency: string;
        investedAmount: number;
        currentValue: number;
        profit: number;
    }> {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { currency: true },
        });
        if (!user?.currency) throw new BadRequestException('User currency not found.');

        const accounts = await this.prisma.investmentAccounts.findMany({
            where: { userId },
            include: {
                investmentCategorieVariable: true,
                movements: {
                    include: { movement: { select: { amount: true, isPay: true } } },
                },
            },
        });

        const currencyRate = new Decimal(String(await this.stockPriceService.searchUSD(user.currency)));
        if (currencyRate.lessThanOrEqualTo(0)) {
            throw new BadRequestException(`The USD exchange rate for currency "${user.currency}" is invalid.`);
        }

        let investedAmount = new Decimal(0);
        let currentValue = new Decimal(0);

        for (const account of accounts) {
            let accountPrincipal = new Decimal(0);

            for (const relation of account.movements) {
                const movement = relation.movement;
                if (!movement?.isPay) continue;

                const amount = new Decimal(String(movement.amount ?? 0));
                const isOutflow = relation.type === 'SELL' || relation.type === 'WITHDRAWAL';
                accountPrincipal = isOutflow
                    ? accountPrincipal.minus(amount)
                    : accountPrincipal.plus(amount);
            }

            investedAmount = investedAmount.plus(accountPrincipal);

            if (account.category === InvestmentCategory.VARIABLE && account.investmentCategorieVariable) {
                try {
                    const livePrice = await this.getLiveMarketPrice(
                        account.investmentCategorieVariable.symbol,
                        account.type,
                    );
                    const valueUsd = livePrice.mul(account.investmentCategorieVariable.quantity);
                    currentValue = currentValue.plus(valueUsd.mul(currencyRate));
                } catch (error) {
                    console.warn(`Could not get current value for ${account.ticker}:`, error);
                    currentValue = currentValue.plus(accountPrincipal);
                }
            } else {
                currentValue = currentValue.plus(accountPrincipal).plus(account.benefit);
            }
        }

        const roundedInvested = investedAmount.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const roundedCurrent = currentValue.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        return {
            currency: user.currency,
            investedAmount: roundedInvested.toNumber(),
            currentValue: roundedCurrent.toNumber(),
            profit: roundedCurrent.minus(roundedInvested).toNumber(),
        };
    }
    async syncIsPayWithInvestment(
        isPaid: boolean,
        movementId: string,
        userId: string,
        amount: Decimal,
        tx: Prisma.TransactionClient,
    ){
        const result = await this.relationinvestmentWithMovementsa(movementId, tx)
        if (!result) return

        const { relation } = result
        const account = relation.investmentAccount

        if (account.category === InvestmentCategory.FIXED) {
            await this.invalidCache(userId)
            return
        }

        const categoryId = account.categorieVariableId
        if (!categoryId) throw new BadRequestException('Bad request for variable investment')

        if (isPaid) {
            await this.applyVariableMovement(userId, categoryId, relation.id, amount, tx)
        } else {
            await this.reverseVariableMovement(categoryId, userId, relation.id, amount, tx)
        }

        await this.invalidCache(userId)
    }
    async deleteMovementInvestmentVariable(movementId: string ,  userId:string , isPay: boolean , tx: Prisma.TransactionClient){
        const result = await this.relationinvestmentWithMovementsa(movementId, tx)
        if (!result) return

        const { amount, relation } = result
        const account = relation.investmentAccount

        if (account.category === InvestmentCategory.FIXED) {
            const fixedCategory = account.investmentCategorieFixed
            if (!fixedCategory) throw new BadRequestException('Fixed investment category not found')
            if (fixedCategory.feePaied > 0) {
                throw new BadRequestException('You cannot delete this movement while fixed investment fees have been paid')
            }
        } else {
            const categoryId = account.categorieVariableId
            if (!categoryId) throw new BadRequestException('Variable investment category not found')
            if (isPay) {
                await this.reverseVariableMovement(categoryId, userId, relation.id, amount.amount, tx)
            }
        }

        await tx.movementsInvestmentAccounts.delete({ where: { id: relation.id } })

        const remainingRelations = await tx.movementsInvestmentAccounts.count({
            where: { investmentAccountId: account.id },
        })

        if (remainingRelations === 0) {
            await tx.investmentAccounts.delete({
                where: { id: account.id, userId },
            })

            if (account.categorieFixedId) {
                await tx.investmentCategorieFixed.delete({
                    where: { id: account.categorieFixedId, userId },
                })
            }
            if (account.categorieVariableId) {
                await tx.investmentCategorieVariable.delete({
                    where: { id: account.categorieVariableId, userId },
                })
            }
        }

        await this.invalidCache(userId)
    }
    @Cron(CronExpression.EVERY_WEEK)
    async runWeeklyInvestmentVariables(): Promise<void> {
        try {
            console.log('executing investment cron job');

            const investmentAccounts = await this.prisma.investmentAccounts.findMany({
                select: { userId: true },
                distinct: ['userId'],
            });

            for (const account of investmentAccounts) {
                await this.refreshVariableInvestmentBenefits(account.userId);
                await this.refreshInvestmentFixedBenefits(account.userId);
            }

            console.log('Cron successfull');
        } catch (error) {
            console.error('Error in the cron:', error instanceof Error ? error.message : error);
        }
    }
    async findCategoriesVariable(userId: string): Promise<InvestmentCategoryVariableResponse[]> {
        const cacheData = await this.redis.get(`${this.cacheCategoriesVariable}${userId}`)
        if(cacheData){
            const cacheResponse: InvestmentCategoryVariableResponse[] = JSON.parse(cacheData)
            return cacheResponse
        }
        const categoriyVariable = await this.prisma.investmentCategorieVariable.findMany({
            where:{userId}
        })
        await this.redis.set(`${this.cacheCategoriesVariable}${userId}`, JSON.stringify(categoriyVariable))
        return categoriyVariable

    }
    async findCategoriesFixed(userId: string): Promise<InvestmentCategoryFixedResponse[]> {
        const cacheData = await this.redis.get(`${this.cacheCategoriesFixed}${userId}`)
        if(cacheData){
            const cacheResponse: InvestmentCategoryFixedResponse[] = JSON.parse(cacheData)
            return cacheResponse
        }
        const categoriyfixed = await this.prisma.investmentCategorieFixed.findMany({
            where:{userId}
        })
        await this.redis.set(`${this.cacheCategoriesFixed}${userId}`, JSON.stringify(categoriyfixed))
        return categoriyfixed

    }

    private async createInvestmentFixed(
        dto: CreateInvestmentCategoryFixedDto,
        userId: string,
    ): Promise<{ id: string; interest: Decimal | null }> {
        return await this.prisma.investmentCategorieFixed.create({
            data: {
                name: dto.name,
                userId,
                fee: dto.fee,
                feePaied: dto.feePaied,
                interest: dto.interest ?? null,
                valueFee: 0,
            },
            select: {
                id: true,
                interest: true,
            },
        });
    }
    private async getLiveMarketPrice(symbol: string, type: InvestmentType): Promise<Decimal> {
        let livePrice: number;

        if (type === InvestmentType.CRYPTO) {
            livePrice = await this.stockPriceService.getCurrentPriceByTicker(symbol);
        } else if (type === InvestmentType.STOCK) {
            livePrice = await this.stockPriceService.getCurrentPrice(symbol);
        } else {
            throw new BadRequestException(`The live price is only supported for stock and crypto investments.`);
        }

        const existingTicker = await this.prisma.marketPrice.findFirst({
            where: { ticker: symbol },
            select: { id: true }
        });

        if (existingTicker) {
            await this.prisma.marketPrice.update({
                where: { id: existingTicker.id },
                data: { currentPrice: livePrice }
            });
        } else {
            await this.prisma.marketPrice.create({
                data: { ticker: symbol, currentPrice: livePrice }
            });
        }

        return new Decimal(String(livePrice));
    }
    private async verifySale(dto: SellVariableDto , categoryVariableId: string , userId: string){
        const sale = new Decimal(dto.amountSold)
        const amountTotalVariable = await this.prisma.investmentCategorieVariable.findFirst({
            where: {id: categoryVariableId , userId},
            select:{ totalAmount: true}
        })
        if (!amountTotalVariable) throw new NotFoundException('resource not found')
        
        
        if (sale.greaterThan(amountTotalVariable.totalAmount)) {
            throw new BadRequestException('Insufficient amount to sell.');
        }
        return amountTotalVariable.totalAmount
    }
     benefitVariableInvestment(){
        try{
            console.log('executing cron job for variable investment benefit')
        }
        catch(err){
            console.error('Error in the cron for variable investment benefit:', err)
        }
    }
    private async convertAmountToQuantity(
        symbol: string,
        amount: Decimal | number | string,
        userId: string,
        priceLive?: Decimal 
    ): Promise<Decimal> {
        const normalizedAmount = amount instanceof Decimal
            ? amount
            : new Decimal(String(amount));
        const currecyUser = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { currency: true }
        });
        if(!currecyUser || !currecyUser.currency){
            throw new BadRequestException(`User currency not found.`);
        }
        const userCurrencyRate = await this.stockPriceService.searchUSD(currecyUser.currency);
        const normalizedCurrencyRate = new Decimal(String(userCurrencyRate));

        if (normalizedCurrencyRate.lessThanOrEqualTo(0)) {
            throw new BadRequestException(`The USD exchange rate for currency "${currecyUser.currency}" is invalid.`);
        }

        const amountInUsd = normalizedAmount.div(normalizedCurrencyRate);

        const marketPrice = await this.prisma.marketPrice.findFirstOrThrow({
            where: { ticker: symbol },
            select: { currentPrice: true }
        });

        const sourcePrice = priceLive ??  marketPrice.currentPrice

        if (sourcePrice === null || sourcePrice === undefined) {
            throw new BadRequestException(`Market price for symbol "${symbol}" not found.`);
        }

        const normalizedPrice = sourcePrice instanceof Decimal
            ? sourcePrice
            : new Decimal(String(sourcePrice));

        if (normalizedPrice.lessThanOrEqualTo(0)) {
            throw new BadRequestException(`Market price for symbol "${symbol}" is zero or invalid.`);
        }
        console.log('Calculating quantity for symbol:', symbol, 'with local amount:', normalizedAmount.toString(), 'USD value:', amountInUsd.toString(), 'and price:', normalizedPrice.toString());
        const quantity = amountInUsd.div(normalizedPrice);
        return quantity.toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
    }
    private async createInvestmentVariable(
        symbol: string,
        userId: string,
    ): Promise<{ id: string }> {
        const existingVariable = await this.prisma.investmentCategorieVariable.findFirst({
            where: {
                userId,
                symbol: symbol.toUpperCase(),
            },
            select: { id: true }
        })

        if (existingVariable) return existingVariable

        return await this.prisma.investmentCategorieVariable.create({
                data:{
                    userId,
                    symbol: symbol.toUpperCase(),
                },
                select:{
                    id: true
                }
            })
    }

    private async createInvestmentAccount(
        dto: CreateInvestementAccountDto,
        userId: string,
        investmentCategoryFixedId: string | null,
        investmentCategoryVariableId: string | null,
    ): Promise<InvestmentAccountResponse> {
        let tiker = ''
        let category: InvestmentCategory = InvestmentCategory.FIXED

        if (dto.type === 'CRYPTO') {
            const searchResultCoins = await this.stockPriceService.searchAsset(dto.name)
            const coin = searchResultCoins[0]
            if(!coin) throw new BadRequestException(`No crypto asset found for "${dto.name}"`)

            const tickerToSave = coin.symbol.toUpperCase()
            category = InvestmentCategory.VARIABLE
            const tikerSaved = await this.prisma.marketPrice.findFirst({
                where:{ticker: tickerToSave}
            })
            tiker = tickerToSave
            if(!tikerSaved){
                 await this.prisma.marketPrice.create({
                    data:{
                        ticker: tiker,
                         currentPrice: 0
                    }
                })
            }
        }

        if (dto.type === 'STOCK') {
            const searchResults = await this.stockPriceService.searchStocks(dto.name);
            const stock = searchResults[0]
            if(!stock) throw new BadRequestException(`No stock asset found for "${dto.name}"`)

            const tickerToSave = stock.symbol.toUpperCase()
            category = InvestmentCategory.VARIABLE
            const tikerSaved = await this.prisma.marketPrice.findFirst({
                where:{ticker: tickerToSave}
            })
            tiker = tickerToSave
            if(!tikerSaved){
                 await this.prisma.marketPrice.create({
                    data:{
                        ticker: tiker,
                         currentPrice: 0
                    }
                })
                
            }
        }

        if (dto.type === 'CDT' || dto.type === 'LOAN' || dto.type === 'REAL_ESTATE') {
            tiker = dto.name.trim().toUpperCase();
            category = InvestmentCategory.FIXED;
        }

        if (tiker.length === 0 || tiker === undefined) {
            throw new BadRequestException(`No market asset found for "${dto.name}"`);
        }
        if(category === "VARIABLE"){
            if(!investmentCategoryVariableId) throw new BadRequestException("Oops! The variable category ID came back null.")

            const existingInvestment = await this.prisma.investmentAccounts.findFirst({
                where: {
                    userId,
                    ticker: tiker,
                    type: dto.type,
                    category: InvestmentCategory.VARIABLE,
                },
                select: {
                    id: true,
                    categorieVariableId: true,
                },
            })

            if (existingInvestment) {
                const updatedInvestment = await this.prisma.investmentAccounts.update({
                    where: { id: existingInvestment.id },
                    data: {
                        name: dto.name,
                        horizon: dto.horizon,
                        goal: dto.goal,
                        categorieVariableId: investmentCategoryVariableId,
                    },
                })
                await this.invalidCache(userId)
                return updatedInvestment
            }
        }else{
            if(!investmentCategoryFixedId) throw new BadRequestException("Oops! The variable category ID came back null.")
        }
        const createInvestment = await this.prisma.investmentAccounts.create({
            data:{
                userId,
                ticker: tiker,
                category: category,
                ...dto,
                categorieFixedId: investmentCategoryFixedId,
                categorieVariableId: investmentCategoryVariableId ,
                benefit: 0.00
            }
        })
        await this.invalidCache(userId)
        return createInvestment
        
    }
    private async createMovementInvestment(
        dto: CreateMovementInvestmentDto,
        userId: string,
        categoryFixedId: string | null,
        categoryVariableId: string | null,
        investmentAccountId: string,
    ): Promise<InvestmentMovementResponse> {
    
    await this.findInvestmentAndType(userId, investmentAccountId);

    const userMovement = await this.findAndVerifyOwnership(dto.movementId, userId);

    const movementInvestment = await this.prisma.movementsInvestmentAccounts.create({
    data: {
        investmentAccount: {
            connect: { id: investmentAccountId }
        },
        movement: {
            connect: { id: dto.movementId }
        },
        type: dto.type,
    }
});

    const investment = await this.prisma.investmentAccounts.findFirst({
        where: { id: investmentAccountId }
    });

    const amountMovement = userMovement.amount;

    if (!investment || !amountMovement) {
        throw new BadRequestException('Investment account or movement amount cannot be null');
    }

   
    let investmentCategoryFixed: InvestmentCategoryFixedResponse | null = null;
    const isFixedType = ['CDT', 'LOAN', 'REAL_ESTATE'].includes(investment.type);

    if (isFixedType) {
        if (!categoryFixedId) {
            throw new BadRequestException('Category fixed ID is required for this investment type');
        }

        investmentCategoryFixed = await this.prisma.investmentCategorieFixed.findFirst({
            where: { id: categoryFixedId, userId }
        });

        if (!investmentCategoryFixed?.interest) {
            throw new BadRequestException('Interest rate is required for fixed investments');
        }
    }

    const fixedInterest = investmentCategoryFixed?.interest
        ? new Decimal(String(investmentCategoryFixed.interest))
        : null;

    const actionCategoryId = categoryVariableId ?? investmentCategoryFixed?.id ?? null;
    const loanInstallments = investmentCategoryFixed?.fee ?? undefined;
    const paidInstallments = investmentCategoryFixed?.feePaied ?? undefined;

    if (userMovement.isPay) await this.actions(
        investment.type,
        amountMovement,
        fixedInterest,
        movementInvestment.transactionDate,
        investment.id,
        userId,
        movementInvestment.id,
        actionCategoryId,
        userMovement.id,
        loanInstallments,
        paidInstallments
    );


    this.invalidCache(userId);
    return movementInvestment;
}
    
    
     
    private  async findInvestmentAndType (userId:string, investmentId:string){
        const cache = await this.redis.get(`${this.cacheInvestment}${userId}`)
        if(cache){
            const cacheResponse: FindInvestmentResponse = JSON.parse(cache)
            return cacheResponse
        }
        const findInvestment = await this.prisma.investmentAccounts.findFirstOrThrow({where:{userId , id: investmentId}})
        if(!findInvestment)throw new BadRequestException('you need it an investment')
        return findInvestment
    }
    private async invalidCache(userId: string){
        await this.redis.del(`${this.cacheInvestment}${userId}`)
        await this.redis.del(`${this.cacheMovementInvestment}${userId}`)
        await this.redis.del(`${this.cacheCategoriesVariable}${userId}`)
        await this.redis.del(`${this.cacheCategoriesFixed}${userId}`)
    }
    private async actions (
        type: InvestmentType,
        initialMovement: Decimal,
        interest: Decimal | null | undefined,
        startDate: Date,
        investmetAcountId: string,
        userId: string,
        movementsInvestmentId: string,
        categoryId: string | null | undefined,
        sourceMovementId?: string,
        loanInstallments?: number,
        paidInstallments?: number,
) {
    switch (type){
        case 'CDT':
            if (!initialMovement || !interest) {
                throw new BadRequestException('the amount and interest must not null or undefined');
            }
             await this.calculateCdts(initialMovement, interest, startDate, investmetAcountId, userId);
            break;
        case 'REAL_ESTATE':

            if (!initialMovement || !interest) {
                throw new BadRequestException('the amount and interest must not null or undefined');
            }
            await this.calculateRealEstateValue(initialMovement, interest, startDate, investmetAcountId, userId);
            break;
        case 'CRYPTO':
            if (!investmetAcountId) {
            throw new BadRequestException('the id of Investment acount must not null');
            }
            if (!categoryId) {
                throw new BadRequestException('the category variable id must not null');
            }
            await this.applyVariableMovement(userId, categoryId, movementsInvestmentId, initialMovement);
            break;
        case 'STOCK':
            if (!investmetAcountId) {
            throw new BadRequestException('the id of Investment acount must not null');
            }
            if (!categoryId) {
                throw new BadRequestException('the category variable id must not null');
            }
            await this.applyVariableMovement(userId, categoryId, movementsInvestmentId, initialMovement);
            break;
        case 'LOAN':
            if (!initialMovement || !interest) {
                throw new BadRequestException('the amount and interest must not null or undefined');
            }
            if (!categoryId) {
                throw new BadRequestException('the category fixed id must not null');
            }
            if (!sourceMovementId) {
                throw new BadRequestException('The source movement id is required for loan investments');
            }
            if (loanInstallments === undefined || paidInstallments === undefined) {
                throw new BadRequestException('Loan installments and paid installments are required');
            }
            await this.calculateLoan(interest, loanInstallments, paidInstallments, categoryId, investmetAcountId, sourceMovementId, userId);
    }
}
    async relationinvestmentWithMovementsa(movementId: string, tx: Prisma.TransactionClient){
        console.log('movementId:', movementId)
        const amount = await tx.movements.findFirstOrThrow({where:{id:movementId}})
        const relation = await tx.movementsInvestmentAccounts.findFirst({
            where: {
                OR: [
                    { movementId ,},
                    { id: movementId },
                ],
            },
            include: {
                investmentAccount: { include: { investmentCategorieVariable: true, investmentCategorieFixed: true } }
            },
        });
        if(!relation) return null
        return{amount, relation}
    }
    private async applyVariableMovement(
        userId: string,
        categoriesVariablesId: string,
        movementsInvestmentId: string,
        amount: Decimal,
        tx?: Prisma.TransactionClient
    ) {
        const execute =  async (tx:Prisma.TransactionClient) => {
            const movement = await tx.movementsInvestmentAccounts.findUniqueOrThrow({
                where: { id: movementsInvestmentId },
                select: { type: true },
            });
            const investmentQuantity = await tx.investmentCategorieVariable.findUniqueOrThrow({
                where:{id: categoriesVariablesId},
                select:{quantity: true , symbol: true}
            })
            const investmentAccount = await tx.investmentAccounts.findFirstOrThrow({
                where:{userId , categorieVariableId: categoriesVariablesId},
                select:{type: true}
            })


            if (movement.type !== 'BUY' && movement.type !== 'SELL') return null;
            const priceLive = await this.getLiveMarketPrice(investmentQuantity.symbol , investmentAccount.type)
            const quantity = await this.convertAmountToQuantity( 
                investmentQuantity.symbol ,  
                amount , 
                userId,
                priceLive
            );
            if (!quantity || quantity.lessThanOrEqualTo(0)) {
                throw new BadRequestException('The movement quantity must be greater than zero');
            }

            if (movement.type === 'BUY') {
            const bought = await tx.investmentCategorieVariable.updateMany({
                where: { id: categoriesVariablesId, userId },
                data: { 
                    quantity: { increment: quantity },
                    totalAmount: {increment: amount }
                },
            });
            if (bought.count === 0) throw new NotFoundException('Investment holding not found');
                await tx.movementsInvestmentAccounts.update({
                    where: { id: movementsInvestmentId },
                    data: { quantityApplied: quantity },
                });
                return true;
            }

            const sold = await tx.investmentCategorieVariable.updateMany({
                where: { id: categoriesVariablesId, userId, quantity: { gte: quantity } },
                data: { quantity: { decrement: quantity } },
            });
            if (sold.count === 0) {
                throw new BadRequestException('Holding not found or you cannot sell more than you hold');
            }
            await tx.movementsInvestmentAccounts.update({
                where: { id: movementsInvestmentId },
                data: { quantityApplied: quantity },
            });
            return true;
        };
        return tx ? execute(tx) : this.prisma.$transaction(execute);

    }
    private async reverseVariableMovement(
        categoryVariableId: string,
        userId: string,
        movementsInvestmentId: string,
        amount: Decimal,
        tx: Prisma.TransactionClient,
    ): Promise<void> {
        const movement = await tx.movementsInvestmentAccounts.findUniqueOrThrow({
            where: { id: movementsInvestmentId },
            select: { type: true, quantityApplied: true },
        })
        const investment = await tx.investmentCategorieVariable.findUniqueOrThrow({
            where: { id: categoryVariableId, userId },
            select: { symbol: true, quantity: true },
        })
        const account = await tx.investmentAccounts.findFirstOrThrow({
            where: { userId, categorieVariableId: categoryVariableId },
            select: { type: true },
        })

        let quantity: Decimal | null = movement.quantityApplied
            ? new Decimal(String(movement.quantityApplied))
            : null;
        if (!quantity) {
            const livePrice = await this.getLiveMarketPrice(investment.symbol, account.type)
            quantity = await this.convertAmountToQuantity(investment.symbol, amount, userId, livePrice)
        }
        if (!quantity || quantity.lessThanOrEqualTo(0)) {
            throw new BadRequestException('The movement quantity must be greater than zero')
        }

        if (movement.type === 'BUY') {
            const reversed = await tx.investmentCategorieVariable.updateMany({
                where: { id: categoryVariableId, userId, quantity: { gte: quantity } },
                data: {
                    quantity: { decrement: quantity },
                    totalAmount: { decrement: amount },
                },
            })
            if (reversed.count === 0) throw new BadRequestException('Cannot reverse more investment than the holding contains')
        } else if (movement.type === 'SELL') {
            await tx.investmentCategorieVariable.update({
                where: { id: categoryVariableId, userId },
                data: { quantity: { increment: quantity } },
            })
        }

        await tx.movementsInvestmentAccounts.update({
            where: { id: movementsInvestmentId },
            data: { quantityApplied: null },
        });
    }
    private elapsedYears(from: Date, to: Date = new Date()): Decimal {
        const msPerDay = 1000 * 60 * 60 * 24;
        const days = Math.max(0, Math.floor((to.getTime() - from.getTime()) / msPerDay));
        return new Decimal(days).div(365);
    }   
    private compoundValue(principal: Decimal, annualRate: Decimal, from: Date): Decimal {
        if (principal.lessThanOrEqualTo(0)) throw new BadRequestException('Principal must be greater than zero');
        if (annualRate.lessThanOrEqualTo(-1)) throw new BadRequestException('Invalid rate');

        return principal
            .mul(annualRate.plus(1).pow(this.elapsedYears(from)))
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    }

    private async syncUnrealizedGain(
        InvestmentAccountId: string,
        userId: string,
        totalGain: Decimal,
    ) {
        await this.prisma.$transaction(async (tx) => {
            const investmentAccount = await tx.investmentAccounts.findFirstOrThrow({
            where: { id: InvestmentAccountId },
                select: { benefit: true },
            });

            const delta = totalGain.minus(new Decimal(String(investmentAccount.benefit ?? 0)));
            if (delta.isZero()) return;

            await tx.investmentAccounts.update({
                where: { id: InvestmentAccountId },
                data: { benefit: {increment: delta}},
            });
            await tx.balanceSection.update({
                where: { userId_nameBalance: { userId, nameBalance: 'INVESTMENTS' } },
                data: { balance: { increment: delta } },
            });
            await tx.balanceSection.update({
                where: { userId_nameBalance: { userId, nameBalance: 'TOTAL' } },
                data: { balance: { increment: delta } },
            });
    });
    }
    async refreshInvestmentFixedBenefits(userId: string): Promise<void> {
        
        const accounts = await this.prisma.investmentAccounts.findMany({
            where: {
                userId,
                category: InvestmentCategory.FIXED,
            },
            include: {
                investmentCategorieFixed: true,
                movements: {
                    include: {
                        movement: {
                            select: {
                                amount: true,
                                date: true,
                                isPay: true,
                            },
                        },
                    },
                    orderBy: {
                        transactionDate: 'asc',
                    },
                },
            },
        });

        await Promise.all(accounts.map(async (account) => {
            const fixedCategory = account.investmentCategorieFixed;
            if (!fixedCategory?.interest) return;

            try {
                const annualRate = new Decimal(String(fixedCategory.interest));
                const lots: Array<{ principal: Decimal; startDate: Date }> = [];

                for (const investmentMovement of account.movements) {
                    const movement = investmentMovement.movement;
                    if (!movement?.amount || !movement.isPay) continue;

                    const amount = new Decimal(String(movement.amount));
                    if (amount.lessThanOrEqualTo(0)) continue;

                    if (investmentMovement.type === 'BUY' || investmentMovement.type === 'DEPOSIT') {
                        const startDate = movement.date
                            ? new Date(movement.date)
                            : new Date(investmentMovement.transactionDate);
                        lots.push({ principal: amount, startDate });
                    } else if (investmentMovement.type === 'SELL' || investmentMovement.type === 'WITHDRAWAL') {
                        let remaining = amount;

                        for (let index = 0; index < lots.length && remaining.greaterThan(0); index += 1) {
                            const lot = lots[index];
                            const deducted = lot.principal.lessThanOrEqualTo(remaining)
                                ? lot.principal
                                : remaining;
                            lot.principal = lot.principal.minus(deducted);
                            remaining = remaining.minus(deducted);
                        }
                    }
                }

                let totalBenefit = new Decimal(0);

                if (account.type === InvestmentType.CDT || account.type === InvestmentType.REAL_ESTATE) {
                    for (const lot of lots) {
                        if (lot.principal.lessThanOrEqualTo(0)) continue;

                        const currentValue = this.compoundValue(lot.principal, annualRate, lot.startDate);
                        totalBenefit = totalBenefit.plus(currentValue.minus(lot.principal));
                    }
                } else if (account.type === InvestmentType.LOAN) {
                    const paidInstallments = fixedCategory.feePaied;

                    for (const lot of lots) {
                        if (lot.principal.lessThanOrEqualTo(0)) continue;

                        const paidInterest = lot.principal
                            .mul(annualRate)
                            .mul(paidInstallments);
                        totalBenefit = totalBenefit.plus(paidInterest);
                    }
                }

                totalBenefit = totalBenefit.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
                await this.syncUnrealizedGain(account.id, userId, totalBenefit);
            } catch (error) {
                console.warn(`Could not calculate fixed benefit for investment ${account.id}:`, error);
            }
        }));
    }
    async refreshVariableInvestmentBenefits(userId: string): Promise<void> {
        if (!userId) return;
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { currency: true },
        });
        if (!user?.currency) return;

        let currencyRate: Decimal;
        try {
            currencyRate = new Decimal(String(await this.stockPriceService.searchUSD(user.currency)));
        } catch (error) {
            console.warn(`Could not refresh variable investment benefits for user ${userId}:`, error);
            return;
        }
        if (currencyRate.lessThanOrEqualTo(0)) return;

        const accounts = await this.prisma.investmentAccounts.findMany({
            where: { userId, category: InvestmentCategory.VARIABLE },
            include: {
                investmentCategorieVariable: true,
                movements: {
                    include: { movement: { select: { amount: true, isPay: true } } },
                },
            },
        });

        await Promise.all(accounts.map(async (account) => {
            const variableCategory = account.investmentCategorieVariable;
            if (!variableCategory) return;

            try {
                const livePrice = await this.getLiveMarketPrice(variableCategory.symbol, account.type);
                const quantity = new Decimal(String(variableCategory.quantity ?? 0));

                if (quantity.lessThanOrEqualTo(0)) {
                    await this.syncUnrealizedGain(account.id, userId, new Decimal(0));
                    return;
                }

                const currentValue = livePrice.mul(quantity).mul(currencyRate);
                let investedCapital = new Decimal(0);

                for (const investmentMovement of account.movements) {
                    if (!investmentMovement.movement?.isPay) continue;

                    const movementAmount = new Decimal(String(investmentMovement.movement.amount ?? 0));
                    if (investmentMovement.type === 'BUY') {
                        investedCapital = investedCapital.plus(movementAmount);
                    } else if (investmentMovement.type === 'SELL') {
                        investedCapital = investedCapital.minus(movementAmount);
                    }
                }

                if (account.movements.length === 0) {
                    investedCapital = new Decimal(String(variableCategory.totalAmount ?? 0));
                }

                const benefit = currentValue
                    .minus(investedCapital)
                    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

                await this.syncUnrealizedGain(account.id, userId, benefit);
            } catch (error) {
                console.warn(`Could not calculate benefit for investment ${account.id}:`, error);
            }
        }));
    }
    private async calculateCdts(
        initialAmount: Decimal,
        annualRate: Decimal,
        startDate: Date,
        investmentAccountId: string,
        userId: string,
    ) {
        const currentValue = this.compoundValue(initialAmount, annualRate, startDate);
        await this.syncUnrealizedGain(investmentAccountId, userId, currentValue.minus(initialAmount));
        return currentValue;
    }

    private async calculateRealEstateValue(
        purchasePrice: Decimal,
        annualAppreciationRate: Decimal,
        purchaseDate: Date,
        investmentAccountId: string,
        userId: string,
    ): Promise<Decimal> {
        const currentValue = this.compoundValue(purchasePrice, annualAppreciationRate, purchaseDate);
        await this.syncUnrealizedGain(investmentAccountId, userId, currentValue.minus(purchasePrice));
        return currentValue;
    }


    private async calculateLoan(
        annualRate: Decimal,
        installments: number,
        paidInstallments: number,
        categoryFixedId: string,
        investmentAccountId: string,
        movementId: string,
        userId: string,
    ) {
        await this.findAndVerifyOwnership(movementId, userId);
        const { amount } = await this.prisma.movements.findUniqueOrThrow({
            where: { id: movementId },
            select: { amount: true },
        });
        const principal = new Decimal(String(amount));

        if (principal.lessThanOrEqualTo(0)) throw new BadRequestException('Principal must be greater than zero');
        if (!Number.isInteger(installments) || installments <= 0) throw new BadRequestException('Invalid installments');
        if (!Number.isInteger(paidInstallments) || paidInstallments < 0 || paidInstallments >= installments) {
            throw new BadRequestException('Invalid paid installments');
        }

        const round = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

        const capitalInstallment = principal.div(installments);
        const interestInstallment = principal.mul(annualRate);
        const installmentAmount = capitalInstallment.plus(interestInstallment);

        const paidInterest = interestInstallment.mul(paidInstallments);

        await this.prisma.$transaction([
            this.prisma.investmentCategorieFixed.update({
                where: { id: categoryFixedId, userId },
                data: { valueFee: round(installmentAmount) },
            }),
            this.prisma.investmentAccounts.update({
                where: { id: investmentAccountId, userId },
                data: { benefit: { increment: paidInterest } },
            }),
        ]);

        return {
            capitalInstallment: round(capitalInstallment),
            interestInstallment: round(interestInstallment),
            installmentAmount: round(installmentAmount),
            paidInterest: round(paidInterest),
        };
    }
   private async findAndVerifyOwnership(id: string, userId: string):Promise<MovementWithCategory> {
            
            const cacheKey = `movement:${id}`;
            const cacheData = await this.redis.get(cacheKey);
    
            if (cacheData) {
                const movement: MovementWithCategory = JSON.parse(cacheData);
                if (movement.category?.userId !== userId ) {
                    throw new ForbiddenException('You cannot access this movement');
                }
                return movement;
            }
    
            const movement = await this.prisma.movements.findUnique({
                where: { id },
                include: {
                    category: true,
                    institutionFinancial: true,
                }
            });
    
            if (!movement) throw new NotFoundException('Movement not found');
            if (movement.category.userId !== userId) throw new ForbiddenException('You cannot access this movement');
    
            await this.redis.set(
                cacheKey,
                JSON.stringify(movement),
            );
            return movement;
            
        }
    
}