import { Body, Controller, Get, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt.guard";
import { OrchestratorInvestmentDto, SellVariableDto } from "./dto/create-investment.dto";
import { CurrentUser } from "@/common/decorator/current-user.decorator";
import { InvestmentsService } from "./investments.service";


@Controller('investments')
@UseGuards(JwtAuthGuard)    
export class InvestmentController {
    constructor(
        private investmentService: InvestmentsService
    ){}
    @Post('orchestrator')
    async CreateInvestmenFull(
        @Body() dto: OrchestratorInvestmentDto,
        @CurrentUser('sub') userId: string
    ){
        await this.investmentService.orchestratorInvestment(dto, userId)
    }
    @Post('sell-variable/:id')
    async sellVariable(
        @Body() dto: SellVariableDto,
        @CurrentUser('sub') userId: string,
        @Param('id') categoryVariableId: string
    ){
        await this.investmentService.sellVariables(dto, userId, categoryVariableId)
    }
    @Get('investment-accounts')
    async getCategoriesInvestment(
        @CurrentUser('sub') userId: string
    ){
        return await this.investmentService.findInvestment(userId)
    }
    @Get('portfolio-summary')
    async getPortfolioSummary(
        @CurrentUser('sub') userId: string
    ){
        return await this.investmentService.getInvestmentPortfolioSummary(userId)
    }
    @Get('categories-variable')
    async getCategoriesVariable(
        @CurrentUser('sub') userId: string
    ){
        return await this.investmentService.findCategoriesVariable(userId)
    }
    @Get('categories-fixed')
    async getCategoriesFixed(
        @CurrentUser('sub') userId: string
    ){
        return await this.investmentService.findCategoriesFixed(userId)
    }
    @Get('movements-investments/:investmentId')
    async getAllInvestments(
        @Param('investmentId') investmentId: string,
        @CurrentUser('sub') userId: string
    ){
        return await this.investmentService.findAllMovementsInvestment( investmentId, userId)
    }
    @Get('relation/:movementId')
    async findRelationInvestmentAndMovement(
        @Param('movementId') movementId: string,
        @CurrentUser('sub') userId: string,
    ){
        return await this.investmentService.findRelationInvestmentAndMovement(movementId, userId)
    }
    @Get('market-price')
    async getAllMarketPrice(
        @CurrentUser('sub') userId: string
    ){
        return await this.investmentService.findAllMarketPrice(userId)
    }
    @Patch('updateFee/:id')
    async updateFeePaied(
        @CurrentUser('sub') userId: string,
        @Body() dto: { fee: number },
        @Param('id') id: string
    ){
        return await this.investmentService.updateFeePaied(id, dto.fee, userId)
    }
}