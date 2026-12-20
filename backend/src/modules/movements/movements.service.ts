import { Injectable, Inject, BadRequestException, NotFoundException, ForbiddenException } from "@nestjs/common";
import { PrismaService } from "@/prisma-config/prisma.service";
import Redis from "ioredis";
import { CreateMovementsDto } from "./dto/create-movements.dto";
import { DeleteMovementDto, UpdateMovementsDto } from "./dto/update-movements.dto";
import { FindMovementsQueryDto } from "./dto/find-movements.dto";
import { ImageProcessorService } from "@/storage/image-processor.service";
import { StorageService } from "@/storage/storage.service";
import { Prisma } from "@generated/prisma/client";
import { Movements, TypeMovement } from "@generated/prisma/browser";
import { MovementWithCategory } from "./entity/return.movements";
import { CategorieResponse } from "../categories/entity/return-movement.";
import { InvestmentsService } from "../investments/investments.service";
import { use } from "passport";

@Injectable()
export class MovementsService {
    constructor(
        private readonly prisma: PrismaService,
        @Inject('REDIS_CLIENT') private readonly redis: Redis,
        private imaggeProccess: ImageProcessorService,
        private storageService: StorageService,
        private readonly investmentService: InvestmentsService,
    ) { }

    async createMovement(
        dto: CreateMovementsDto,
        categoryId: string,
        pageId: string,
        userId: string,
    ) {
        await this.verifyCategoryOwnership(categoryId, userId);

        const movementDescription = dto.description ?? dto.name ?? 'Movimiento';
        const shouldApplyPayment = dto.isPay && dto.typeMovement !== 'INVESTMENT';

        const createdMovement = await this.prisma.$transaction(async (tx) => {

            const newMovement = await tx.movements.create({
                data: {
                    financialPageId: pageId,
                    categoryId,
                    institutionFinancialId: dto.institutionFinancialId,
                    name: dto.name,
                    description: movementDescription,
                    amount: dto.amount,
                    date: dto.date ? new Date(dto.date) : new Date(),
                    isPay: shouldApplyPayment,
                    typeMovement: dto.typeMovement
                }
            });

            if (shouldApplyPayment) {
                
                await this.validateEnoughAvailableBalance(userId, dto.amount , shouldApplyPayment, dto.typeMovement);
                await this.operationMovements(
                    dto.typeMovement,
                    userId,
                    new Prisma.Decimal(String(dto.amount)),
                    tx,
                    dto.isPay,
                    pageId,
                    newMovement.id
                );
            }

            return newMovement;
        });
        await this.invalidateCache(userId, createdMovement.id,pageId)

        return {
            ...createdMovement,
            name: dto.name ?? movementDescription,
            description: movementDescription,
        };
    }

    async updateMovement(
        dto: UpdateMovementsDto,
        id: string,
        userId: string,
        pageId: string,
        file?: Express.Multer.File
    ) {
        await this.findAndVerifyOwnership(id, userId);
        let shouldRefreshInvestmentBenefits = false;

        const updateData: Prisma.MovementsUpdateInput = {
            name: dto.name,
            description: dto.description,
            amount: dto.amount,
            date: dto.date ? new Date(dto.date) : undefined,
            isPay: dto.isPay,
            typeMovement: dto.typeMovement,
            ...(dto.institutionFinancialId !== undefined ? { institutionFinancialId: dto.institutionFinancialId || null } : {}),
        };

        if (file?.buffer) {
            const processed = await this.imaggeProccess.processReceipt(file.buffer);
            updateData.receipUrl = await this.storageService.upload(processed, `avatars/${userId}`);
        }

         await this.prisma.$transaction(async (tx) => {
            const old = await tx.movements.findUniqueOrThrow({ where: { id } }); 

            const next = {
            typeMovement: dto.typeMovement ?? old.typeMovement,
            amount: dto.amount != null ? new Prisma.Decimal(String(dto.amount)) : old.amount,
            isPay: dto.isPay ?? old.isPay,
            institutionId: dto.institutionFinancialId !== undefined ? (dto.institutionFinancialId || null) : old.institutionFinancialId,
            };

            const financialChange =
            next.typeMovement !== old.typeMovement ||
            !next.amount.equals(old.amount) ||
            next.isPay !== old.isPay;

            if (next.isPay && next.typeMovement === 'INVESTMENT') {
                const investmentRelation = await tx.movementsInvestmentAccounts.findFirst({
                    where: { movementId: id },
                    include: { investmentAccount: { select: { userId: true } } },
                });

                if (!investmentRelation) {
                    throw new BadRequestException('Complete the investment details before marking this movement as paid.');
                }
                if (investmentRelation.investmentAccount.userId !== userId) {
                    throw new BadRequestException('This movement is linked to an investment owned by another user.');
                }
            }

             await this.validateEnoughAvailableBalance(userId,next.amount, next.isPay, next.typeMovement )
            if (financialChange) {
                if (old.isPay) {
                    await this.operationMovements(old.typeMovement, userId,  old.amount, tx, false, old.financialPageId,id);
                }
                if (next.isPay) {
                    await this.operationMovements(next.typeMovement, userId,  next.amount, tx, true, old.financialPageId,id);
                }
            }

        

        const update = await tx.movements.update({ where: { id }, data: updateData });
        shouldRefreshInvestmentBenefits = old.typeMovement === 'INVESTMENT' || update.typeMovement === 'INVESTMENT';
        });
    
        if (shouldRefreshInvestmentBenefits) {
            await this.investmentService.refreshInvestmentFixedBenefits(userId);
            await this.investmentService.refreshVariableInvestmentBenefits(userId);
        }

        await this.invalidateCache(userId, id, pageId);
    }

    async getMovements(pageId: string, query: FindMovementsQueryDto, userId: string): Promise<Movements[]> {
        const cacheKey = `movements:${userId}:${pageId}:${JSON.stringify(query)}`;
        const cacheData = await this.redis.get(cacheKey);

        if (cacheData) return JSON.parse(cacheData);

        const movements = await this.prisma.movements.findMany({
            where: {
                category: { userId },
                ...(query.categoryId && { categoryId: query.categoryId }),
                ...(query.typeMovement && { typeMovement: query.typeMovement }),
                financialPageId: pageId
            },
            include: {
                institutionFinancial: true,
            },
            orderBy: { date: 'desc' }
        });
        await this.redis.set(cacheKey, JSON.stringify(movements));
        return movements;
    }

    async deleteMovement(id: string, userId: string, dto: DeleteMovementDto, pageId: string, categoryId: string) {
        const movement = await this.findAndVerifyOwnership(id, userId);
        const investmentRelation = movement.typeMovement === 'INVESTMENT'
            ? await this.prisma.movementsInvestmentAccounts.findFirst({
                where: { movementId: id },
                include: { investmentAccount: true },
            })
            : null;

        await this.deleteIsPaied(userId, dto, id, pageId)

        if (movement.isPay && investmentRelation) {
            if (investmentRelation.investmentAccount.category === 'VARIABLE') {
                await this.investmentService.refreshVariableInvestmentBenefits(userId);
            } else if (investmentRelation.investmentAccount.category === 'FIXED') {
                await this.investmentService.refreshInvestmentFixedBenefits(userId);
            }
        }

        const deleteMovement = await this.prisma.movements.delete({
            where: { id: movement.id, financialPageId: pageId, categoryId: categoryId }
        })
         

        await this.invalidateCache(userId, id,pageId)

        return { message: 'Movement deleted successfully', deleteMovement };
    }
    private  async invalidateCache(
        userId: string,
        id: string,
        pageId: string
    ){
        const cacheMovement = `movement:${id}`
        const cacheCategory = `category:${userId}`
        const cacheCategoryWithPage = `category:${userId}:${pageId}`
        const cacheBalance = `balance${userId}`
        const cacheUserPages = `userPages:${userId}`
        const cacheFinancialPage = `financialPage${pageId}`
        const cacheLastPage = `lastPage:${userId}`
        const pageCategoryKeys = await this.redis.keys(`category:${userId}:*`);
        const movementKeys = await this.redis.keys(`movements:${userId}:${pageId}*`);

        await this.redis.del(cacheMovement);
        await this.redis.del(cacheCategory);
        await this.redis.del(cacheCategoryWithPage);
        await this.redis.del(cacheBalance);
        await this.redis.del(cacheUserPages);
        await this.redis.del(cacheFinancialPage);
        await this.redis.del(cacheLastPage);
        await Promise.all([
            ...movementKeys.map((key) => this.redis.del(key)),
            ...pageCategoryKeys.map((key) => this.redis.del(key)),
        ]);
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

    private async verifyCategoryOwnership(categoryId: string, userId: string):Promise<CategorieResponse> {
        const cacheKey = `category:${categoryId}`;
        const cacheData = await this.redis.get(cacheKey);

        if (cacheData) {
            const category: CategorieResponse = JSON.parse(cacheData);
            if (category.userId !== userId) throw new ForbiddenException('You cannot access this category');
            return category;
        }

        const category = await this.prisma.categories.findUnique({ where: { id: categoryId } });

        if (!category) throw new NotFoundException('Category not found');
        if (category.userId !== userId) throw new ForbiddenException('You cannot create movements in this category');

        await this.redis.set(cacheKey, JSON.stringify(category));
        return category;
    }
   
    private async validateEnoughAvailableBalance(
        userId: string,
        amount: Prisma.Decimal | number,
        isPay: boolean,
        typeMovement: TypeMovement
    ) {
        const availableBalance = await this.prisma.balanceSection.findFirst({
            where: { userId, nameBalance: 'AVAILABLE' },
        });

        if (!availableBalance) {
            throw new NotFoundException('Available balance not found');
        }

        const currentAvailable = new Prisma.Decimal(String(availableBalance.balance).replace(/,/g, ''));
        let  movementAmount = new Prisma.Decimal(String(amount).replace(/,/g, ''));

        if( typeMovement === 'INCOME' && isPay ) return
        if( typeMovement !== 'INCOME' && !isPay) return
        if (movementAmount.greaterThan(currentAvailable)) {
            throw new BadRequestException(
                'The value does not reach enough to pay for this movement',
            );
        }
    }

    private async deleteIsPaied(userId: string, dto: DeleteMovementDto, id: string, pageId: string) {
        const movements = await this.findAndVerifyOwnership(id, userId);

        if (movements.isPay && movements.typeMovement === 'INCOME') {
            await this.validateEnoughAvailableBalance(userId, movements.amount, false, dto.typeMovement)
        }
        if (movements.typeMovement !== 'INCOME' && movements.isPay) {
            await this.validateEnoughAvailableBalance(userId, movements.amount, movements.isPay, movements.typeMovement)
        }

        await this.prisma.$transaction(async (tx) => {
            if (movements.isPay) {
                await this.operationMovements(
                    movements.typeMovement,
                    userId,
                    new Prisma.Decimal(String(movements.amount)),
                    tx,
                    false,
                    pageId,
                    id,
                )
            }
            await this.investmentService.deleteMovementInvestmentVariable(id, userId, movements.isPay, tx)
        })
    }
    private async operationMovements(
        typeMovement: TypeMovement,
        userId: string,
        amount: Prisma.Decimal,
        tx: Prisma.TransactionClient,
        reversePaid: boolean,
        pageId: string,
        movementId: string
    ) {
        let amountPaid = amount
        // If 'reversePaid' is false, negate the amount to reuse 
        // the switch logic for reversal operations (deleting/undoing payments).
        if(reversePaid === false){
            amountPaid = amount.negated()
        }
        switch (typeMovement){
            case 'INCOME':
                await tx.balanceSection.update({
                    where: { userId_nameBalance: { userId, nameBalance: 'AVAILABLE' } },
                    data: { balance: { increment: amountPaid } }
                });
                await tx.balanceSection.update({
                    where: { userId_nameBalance: { userId, nameBalance: 'TOTAL' } },
                    data: { balance: { increment: amountPaid } }
                });
                await tx.financialPages.update({
                    where: { id: pageId },
                    data: {
                        totalIncome: {increment: amountPaid },
                    }
                })
                break;
            case 'EXPENSE':
                await tx.balanceSection.update({
                    where: { userId_nameBalance: { userId, nameBalance: 'AVAILABLE' } },
                    data: { balance: { decrement: amountPaid } }
                });
                await tx.balanceSection.update({
                    where: { userId_nameBalance: { userId, nameBalance: 'TOTAL' } },
                    data: { balance: { decrement: amountPaid } }
                });
                await tx.financialPages.update({
                    where: { id: pageId },
                    data: {
                        totalExpenses: {increment: amountPaid },
                    }
                })
                break;
            case 'SAVING':
                await tx.balanceSection.update({
                    where: { userId_nameBalance: { userId, nameBalance: 'AVAILABLE' } },
                    data: { balance: { decrement: amountPaid } }
                });
                await tx.balanceSection.update({
                    where: { userId_nameBalance: { userId, nameBalance: 'SAVINGS' } },
                    data: { balance: { increment: amountPaid } }
                });
                break;
            case 'INVESTMENT':
                await tx.balanceSection.update({
                    where: { userId_nameBalance: { userId, nameBalance: 'AVAILABLE' } },
                    data: { balance: { decrement: amountPaid } }
                });
                await tx.balanceSection.update({
                    where: { userId_nameBalance: { userId, nameBalance: 'INVESTMENTS' } },
                    data: { balance: { increment: amountPaid } }
                });
                console.log('tercer movmentId: ' ,  movementId)
                await this.investmentService.syncIsPayWithInvestment(reversePaid, movementId, userId, amount, tx)
                break;
            default:
                console.log('an error in operation movements')
                return
        }
    }
}