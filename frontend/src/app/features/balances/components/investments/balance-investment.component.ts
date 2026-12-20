import { Component, inject, OnDestroy, OnInit, signal } from "@angular/core";
import { BalancesServices } from "../../balances.service";
import { BalanceResponse, NameBalance } from "../../interface/balance-response";
import { HttpErrorResponse } from "@angular/common/http";
import { Subscription } from "rxjs";
import { CurrencyPipe } from "@angular/common";
import { UserService } from "../../../users/user.service";
import { InvestmentServices } from "../../../investments/investment.service";
import { InvestmentPortfolioSummary } from "../../../investments/interfaces/investment.interface";

@Component({
    selector: 'app-balance-investment',
    imports: [CurrencyPipe],
    template: `
        <div class="h-full w-full mb-3 ">
            @if (isLoading()) {
                <div class="flex items-center justify-between gap-3">
                    <div class="h-3 w-24 animate-pulse rounded-full bg-white/20"></div>
                    <div class="h-7 w-20 animate-pulse rounded-xl bg-white/10"></div>
                </div>
            }

            @if (!isLoading() && !availableBalance()) {
                <div class="flex items-center justify-center rounded-xl border border-dashed border-white/10 bg-white/5 px-4 py-6 text-sm text-white/70">
                    No hay balances disponibles.
                </div>
            }

            @if (availableBalance(); as balance) {
                <div class="flex h-full flex-col justify-between gap-3">
                     <div class="flex items-center justify-between gap-3  pt-2">
                        <span class="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/70">
                            {{ balance.nameBalance }}
                        </span>
                        <div class="flex h-8 w-8 items-center justify-center bg-white/10 border rounded-2xl  p-0 m-0 ">
                            <img src="./wallet-icon.svg" alt="icon-willet" class="w-5 ">
                        </div>
                    </div>
                    <div class="flex items-end justify-between gap-3">
                        <div class="flex flex-col justify-end">
                            @if (portfolioSummary(); as summary) {
                                <p
                                    class="text-[28px] font-bold leading-none tracking-tight"
                                    [class.text-emerald-400]="summary.profit > 0"
                                    [class.text-red-400]="summary.profit < 0"
                                    [class.text-blue-400]="summary.profit === 0"
                                >
                                    {{ summary.currentValue | currency:summary.currency:'symbol-narrow':'1.2-2' }}
                                </p>
                                <span class="mt-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/55">
                                    Invested {{ summary.investedAmount | currency:summary.currency:'symbol-narrow':'1.2-2' }}
                                </span>
                            } @else {
                                <p class="text-[28px] font-bold leading-none tracking-tight text-blue-400">
                                    {{ balance.balance | currency:(userService.currentUser()?.currency ?? 'COP'):'symbol-narrow':'1.2-2' }}
                                </p>
                                    <span class="mt-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/55">Current investment balance</span>
                            }
                        </div>
                        @if (portfolioSummary(); as summary) {
                            <span
                                class="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm font-semibold"
                                [class.text-emerald-400]="summary.profit > 0"
                                [class.text-red-400]="summary.profit < 0"
                                [class.text-slate-300]="summary.profit === 0"
                                [class.border-emerald-400/30]="summary.profit > 0"
                                [class.bg-emerald-400/10]="summary.profit > 0"
                                [class.border-red-400/30]="summary.profit < 0"
                                [class.bg-red-400/10]="summary.profit < 0"
                                [class.border-slate-400/30]="summary.profit === 0"
                                [class.bg-slate-400/10]="summary.profit === 0"
                            >
                                @if (summary.profit > 0) {
                                    <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                                        <path stroke-linecap="round" stroke-linejoin="round" d="M7 17 17 7M7 7h10v10" />
                                    </svg>
                                } @else if (summary.profit < 0) {
                                    <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                                        <path stroke-linecap="round" stroke-linejoin="round" d="m7 7 10 10M17 7v10H7" />
                                    </svg>
                                }
                                {{ summary.profit | currency:summary.currency:'symbol-narrow':'1.2-2' }}
                            </span>
                        }
                    </div>
                    <div class="flex items-center justify-between gap-3 border-t border-white/10 pt-2">
                        <span class="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/70">
                            Portfolio performance
                        </span>
                        <span class="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/70">
                            @if (portfolioSummary(); as summary) {
                                @if (summary.profit > 0) { Gain }
                                @else if (summary.profit < 0) { Loss }
                                @else { Break-even }
                            } @else {
                                {{ balance.nameBalance }}
                            }
                        </span>
                    </div>
                </div>
            }
        </div>
    `,
})
export class BalanceInvestmentComponent implements OnInit, OnDestroy {
    private readonly balanceService = inject(BalancesServices);
    private readonly investmentService = inject(InvestmentServices);
    readonly userService = inject(UserService);
    private readonly refreshSubscription = new Subscription();

    readonly isLoading = signal(false);
    readonly availableBalance = signal<BalanceResponse | null>(null);
    readonly currencyUser = signal<string | null>(null)
    readonly portfolioSummary = signal<InvestmentPortfolioSummary | null>(null);

    ngOnInit(): void {
        this.getBalances();
        this.refreshSubscription.add(
            this.balanceService.balanceRefresh$.subscribe(() => {
                this.getBalances();
            }),
        );
    }

    ngOnDestroy(): void {
        this.refreshSubscription.unsubscribe();
    }

    private getBalances(): void {
        this.isLoading.set(true);
        this.investmentService.getPortfolioSummary().subscribe({
            next: (summary) => this.portfolioSummary.set(summary),
            error: (error: HttpErrorResponse) => {
                this.portfolioSummary.set(null);
                console.error('error to load investment portfolio summary:', error);
            },
        });

        this.balanceService.getAllBalance().subscribe({
            next: (response: BalanceResponse[]) => {
                const available = (response ?? []).find(
                    (balance) => balance.nameBalance === NameBalance.INVESTMENTS,
                ) ?? null;
                this.availableBalance.set(available);
                this.isLoading.set(false);
            },
            error: (err: HttpErrorResponse) => {
                this.isLoading.set(false);
                console.error('error to load balances:', err);
            },
        });
    }
}