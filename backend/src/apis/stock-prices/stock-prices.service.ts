import { PrismaService } from "@/prisma-config/prisma.service";
import { BadRequestException, Inject, Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import YahooFinance from "yahoo-finance2";
import { StockSearchResult } from "./interfaces/search-stock-prices";

@Injectable()
export class StockPricesService{
    private readonly logger = new Logger(StockPricesService.name)
    constructor (
        private readonly prisma: PrismaService,
        @Inject('YAHOO_FINANCE') private yahooFinance: InstanceType<typeof YahooFinance>
    ){}
   @Cron(CronExpression.EVERY_WEEK)
    async handleCron() {
        this.logger.log('Executing automatic update of market prices...');

        try {
            const activeInvestments = await this.prisma.marketPrice.findMany();
            if (activeInvestments.length === 0) return;

            
            for (const investment of activeInvestments) {
                try {
                    const quote = await this.yahooFinance.quote(investment.ticker);
                    
                    if (quote && quote.regularMarketPrice) {
                        await this.prisma.marketPrice.update({
                            where: { id: investment.id },
                            data: { currentPrice: quote.regularMarketPrice }
                        });
                    }
                } catch (error) {
                    this.logger.warn(`Failed to fetch stock price for ${investment.ticker}`);
                }
            }
            this.logger.log('Stock prices successfully updated.');
        } catch (error) {
            this.logger.error('Error updating prices in the Cron Job', error);
        }
    }
    async getCurrentPrice(symbol: string): Promise<number> {
        const rawTicker = symbol.trim();
        if (!rawTicker) {
            throw new BadRequestException('The ticker is required.');
        }

        const quote = await this.yahooFinance.quote(rawTicker);
        const currentPrice = quote?.regularMarketPrice ?? quote?.price;

        if (currentPrice === null || currentPrice === undefined || Number(currentPrice) <= 0) {
            throw new BadRequestException(`The live price for "${rawTicker}" could not be fetched.`);
        }

        return Number(currentPrice);
    }

    async getCurrentPriceByTicker(symbol: string): Promise<number> {
        const rawTicker = symbol.trim();
        if (!rawTicker) {
            throw new BadRequestException('The ticker is required.');
        }

        const candidateTickers = [
            this.toYahooTicker(rawTicker),
            rawTicker,
        ];

        for (const ticker of candidateTickers) {
            try {
                const quote = await this.yahooFinance.quote(ticker);
                const currentPrice = quote?.regularMarketPrice ?? quote?.price;

                if (currentPrice !== null && currentPrice !== undefined && Number(currentPrice) > 0) {
                    return Number(currentPrice);
                }
            } catch {
                continue;
            }
        }

        throw new BadRequestException(`The live price for "${rawTicker}" could not be fetched.`);
    }

    async searchStocks(query: string): Promise<StockSearchResult[]> {
        return this.searchAsset(query);
    }

    async searchAsset(query: string): Promise<StockSearchResult[]> {
        if (!query || query.trim() === '') {
            return [];
        }

        try {
            const result = await this.yahooFinance.search(query);
            const quotes = result.quotes || [];

            return quotes
                .slice(0, 10)
                .map((item): StockSearchResult => {
                    if (!item.isYahooFinance) {
                        return {
                            symbol: this.normalizeAssetSymbol(item.permalink || item.name),
                            name: item.name,
                            exchange: '',
                            type: 'UNKNOWN',
                        };
                    }

                    return {
                        symbol: this.normalizeAssetSymbol(item.symbol),
                        name: item.shortname ?? item.longname ?? item.symbol,
                        exchange: item.exchDisp ?? item.exchange,
                        type: item.quoteType,
                    };
                });
        } catch (error) {
            return [];
        }
    }

    private normalizeAssetSymbol(symbol: string): string {
        const value = symbol.trim().toUpperCase();
        if (!value) return value;
        return value
            .replace(/USD=X$/, '')
            .replace(/=X$/, '')
            .replace(/-USD$/, '')
            .replace(/-CAD$/, '')
            .replace(/-EUR$/, '')
            .replace(/-GBP$/, '')
            .replace(/-JPY$/, '');
    }

    private toYahooTicker(symbol: string): string {
        const value = symbol.trim().toUpperCase();
        if (!value) return value;
        if (value.includes('-') || value.includes('=') || value.includes('.')) return value;
        return `${value}-USD`;
    }
    async searchUSD(currency: string): Promise<number> {
        const code = currency.trim().toUpperCase();

    if (!code) {
        throw new BadRequestException('The currency code is required.');
    }

    if (code === 'USD') {
        return 1;
    }
    const ticker = `USD${code}=X`;

    try {
        const quote = await this.yahooFinance.quote(ticker);
        const currentPrice = quote?.regularMarketPrice ?? quote?.price;

        if (currentPrice !== null && currentPrice !== undefined && Number(currentPrice) > 0) {
            console.log(Number(currentPrice))                                                                                                                                          
            return Number(currentPrice); //Returns the value of 1 USD in COPa
            
        }
    } catch {

        try {
            const inverseTicker = `${code}=X`; 
            const quote = await this.yahooFinance.quote(inverseTicker);
            const currentPrice = quote?.regularMarketPrice ?? quote?.price;

            if (currentPrice !== null && currentPrice !== undefined && Number(currentPrice) > 0) {
                console.log(Number(currentPrice))
                return 1 / Number(currentPrice);
            }
        } catch {}
    }

    throw new BadRequestException(`The USD rate for currency "${code}" could not be fetched.`);
    }
}