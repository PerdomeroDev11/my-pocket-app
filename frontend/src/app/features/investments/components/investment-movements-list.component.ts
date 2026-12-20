import { CommonModule, CurrencyPipe } from '@angular/common';
import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { catchError, forkJoin, of } from 'rxjs';
import { InvestmentServices } from '../investment.service';
import { UserService } from '../../users/user.service';
import {
  GetInvestmentAccountsResponse,
  InvestmentCategoryFixedResponse,
  InvestmentCategoryVariableResponse,
  MarketPriceResponse,
} from '../interfaces/investment.interface';
import { BalanceInvestmentComponent } from '../../balances/components/investments/balance-investment.component';

@Component({
  selector: 'app-investment-movements-list',
  imports: [CommonModule, CurrencyPipe,BalanceInvestmentComponent],
  templateUrl: 'investment-list.component.html',
})
export class InvestmentMovementsListComponent implements OnInit {
  private readonly investmentService = inject(InvestmentServices);
  readonly userService = inject(UserService);
  private readonly destroyRef = inject(DestroyRef);

  isLoading = signal<boolean>(true);
  readonly categoriesVariable = signal<InvestmentCategoryVariableResponse[]>([]);
  readonly categoriesFixeds = signal<InvestmentCategoryFixedResponse[]>([]);
  readonly marketPriceGlobal = signal<MarketPriceResponse[]>([]);
  readonly investmentAccounts = signal<GetInvestmentAccountsResponse[]>([]);
  readonly updatingFeePaidIds = signal<Set<string>>(new Set<string>());

  ngOnInit(): void {
    this.loadInvestmentData();
    this.investmentService.insvestmentRefresh$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadInvestmentData());
  }

  private loadInvestmentData(): void {
    this.isLoading.set(true);

    forkJoin({
      accounts: this.investmentService.getInvestmentAccounts().pipe(
        catchError((error: HttpErrorResponse) => {
          console.error('Error fetching investment accounts:', error);
          return of([] as GetInvestmentAccountsResponse[]);
        }),
      ),
      fixed: this.investmentService.getCategoriesFixed().pipe(
        catchError((error: HttpErrorResponse) => {
          console.error('Error fetching fixed categories:', error);
          return of([] as InvestmentCategoryFixedResponse[]);
        }),
      ),
      variable: this.investmentService.getCategoriesVariable().pipe(
        catchError((error: HttpErrorResponse) => {
          console.error('Error fetching variable categories:', error);
          return of([] as InvestmentCategoryVariableResponse[]);
        }),
      ),
      marketPrices: this.investmentService.getMarketPrices().pipe(
        catchError((error: HttpErrorResponse) => {
          console.error('Error fetching market prices:', error);
          return of([] as MarketPriceResponse[]);
        }),
      ),
    }).subscribe(({ accounts, fixed, variable, marketPrices }) => {
      this.investmentAccounts.set(accounts);
      this.categoriesFixeds.set(fixed);
      this.categoriesVariable.set(variable);
      this.marketPriceGlobal.set(marketPrices);
      this.isLoading.set(false);
    });
  }

  getFixedAccount(category: InvestmentCategoryFixedResponse): GetInvestmentAccountsResponse | undefined {
    return this.investmentAccounts().find(account => account.categorieFixedId === category.id);
  }

  getVariableAccount(category: InvestmentCategoryVariableResponse): GetInvestmentAccountsResponse | undefined {
    return this.investmentAccounts().find(account => account.categorieVariableId === category.id);
  }

  getMarketPrice(category: InvestmentCategoryVariableResponse): number {
    const account = this.getVariableAccount(category);
    const ticker = account?.ticker || category.symbol;
    const price = this.marketPriceGlobal().find(item => item.ticker === ticker)?.currentPrice;
    return this.toNumber(price);
  }

  getVariableValue(category: InvestmentCategoryVariableResponse): number {
    return this.toNumber(category.quantity) * this.getMarketPrice(category);
  }

  toNumber(value: number | string | null | undefined): number {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  formatDecimal(value: number | string | null | undefined): string {
    return new Intl.NumberFormat('es-CO', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 8,
    }).format(this.toNumber(value));
  }

  adjustFeePaid(investment: InvestmentCategoryFixedResponse, adjustment: 1 | -1): void {
    const current = this.toNumber(investment.feePaied);
    const total = this.toNumber(investment.fee);
    const next = current + adjustment;

    if (next < 0 || next > total || this.updatingFeePaidIds().has(investment.id)) {
      return;
    }

    this.updatingFeePaidIds.update(ids => new Set(ids).add(investment.id));

    this.investmentService.updateFeePaied(investment.id, adjustment).subscribe({
      next: updated => {
        this.categoriesFixeds.update(categories => categories.map(category =>
          category.id === investment.id
            ? { ...category, feePaied: updated.feePaied }
            : category,
        ))

        forkJoin({
          fixed: this.investmentService.getCategoriesFixed(),
          accounts: this.investmentService.getInvestmentAccounts(),
        }).subscribe(({ fixed, accounts }) => {
          this.categoriesFixeds.set(fixed);
          this.investmentAccounts.set(accounts);
        });
      },
      error: (error: HttpErrorResponse) => console.error('Error updating paid fees:', error),
      complete: () => {
        this.updatingFeePaidIds.update(ids => {
          const nextIds = new Set(ids);
          nextIds.delete(investment.id);
          return nextIds;
        });
      },
    });
  }

  getInvestmentMovementAmount(account: GetInvestmentAccountsResponse | undefined): number {
    if (!account?.movements) return 0;

    return account.movements.reduce((total, relation) => {
      const movement = Array.isArray(relation.movement) ? relation.movement[0] : relation.movement;
      if (!movement?.isPay) return total;

      const amount = this.toNumber(movement.amount);
      if (relation.type === 'SELL' || relation.type === 'WITHDRAWAL') {
        return total - amount;
      }
      return total + amount;
    }, 0);
  }
}
