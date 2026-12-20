import { NormalizedNumber } from '@/common/decorator/normalized-amount.decorator'
import { InvestmentHorizon, InvestmentType, TransactionType } from '@generated/prisma/enums'
import { Decimal } from '@prisma/client/runtime/client'
import { Transform, Type } from 'class-transformer'
import { IsDefined, IsEnum, IsNotEmpty, IsNotEmptyObject, IsNumber, IsOptional, IsString, IsUUID, Min, ValidateIf, ValidateNested } from 'class-validator'

export class CreateInvestementAccountDto {
    @IsString()
    @IsNotEmpty()
    name!: string
    @IsEnum(InvestmentType)
    @IsNotEmpty()
    type!: InvestmentType
    @IsEnum(InvestmentHorizon)
    @IsNotEmpty()
    horizon!: InvestmentHorizon
    @NormalizedNumber()
    goal!: Decimal
}

export class CreateMovementInvestmentDto {
    @IsString()
    @IsNotEmpty()
    @IsUUID()
    movementId!: string
    @IsEnum(TransactionType)
    type!: TransactionType
}
export class CreateInvestmentCategoryVariableDto{
    @IsString()
    symbol!: string
    @NormalizedNumber()
    quantity!: Decimal
}
export class CreateInvestmentCategoryFixedDto {
    @IsString()
    name!:  string
    @IsNumber()
    feePaied!: number
    @IsNumber()
    fee!: number
    @IsOptional()
    @Type(() => Number)
    @IsNumber({ maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false })
    @Transform(({ value }) => value === '' || value === undefined || value === null ? undefined : Number(value))
    @Min(0)
    interest?: Decimal
}

export class SellVariableDto{
    @IsNotEmpty()
    @NormalizedNumber()
    amountSold!: number
    @IsString()
    @IsNotEmpty()
    symbol!: string
}


export class OrchestratorInvestmentDto{
    @IsEnum(InvestmentType)
    @IsString()
    @IsNotEmpty()
    type!: InvestmentType

    @ValidateNested()
    @Type(() => CreateInvestementAccountDto)
    createInvestment!: CreateInvestementAccountDto

    @ValidateNested()
    @Type(() => CreateMovementInvestmentDto)
    createMovementInvestment!: CreateMovementInvestmentDto

    @ValidateNested()
    @Type(() => CreateInvestmentCategoryVariableDto)
    createInvestmentCategoryVariable?: CreateInvestmentCategoryVariableDto

    @ValidateIf((o: OrchestratorInvestmentDto) => o.type === InvestmentType.CDT || o.type === InvestmentType.LOAN || o.type === InvestmentType.REAL_ESTATE)
    @IsDefined({ message: 'the type are mandatory.' })
    @IsNotEmptyObject({}, { message: 'the type must not be empty' })
    @ValidateNested()
    @Type(() => CreateInvestmentCategoryFixedDto)
    createInvestmentCategoryFixed?: CreateInvestmentCategoryFixedDto
}
