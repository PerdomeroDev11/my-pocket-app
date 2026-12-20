import { inject, Injectable } from "@angular/core";
import { environment } from "../../../environments/environment";
import { HttpClient } from "@angular/common/http";
import { Observable, Subject, firstValueFrom } from "rxjs";
import {
    GetInvestmentAccountsResponse,
    GetInvestmentResponse,
    InvestmentPortfolioSummary,
    InvestmentCategoryFixedResponse,
    InvestmentCategoryVariableResponse,
    InvestmentMovementJoinResponse,
    MarketPriceResponse,
    OrchestadorInvestmentInterface,
} from "./interfaces/investment.interface";
import { ModalService } from "../../shared/services/modal.service";
import { FormInvestmentConponent } from "./components/form-investment.component";
import { ToastrService } from "ngx-toastr";

@Injectable({ providedIn: 'root' })
export class InvestmentServices {
    private readonly baseUrl = `${environment.apiUrl}/investments`;
    private readonly http = inject(HttpClient);
    private readonly modalService = inject(ModalService);
    private readonly toastr = inject(ToastrService);
    private readonly investmentRefreshSubject = new Subject<void>();
    readonly insvestmentRefresh$ = this.investmentRefreshSubject.asObservable();

    refreshBalance(): void {
        this.investmentRefreshSubject.next();
    }

    refreshInvestments(): void {
        this.investmentRefreshSubject.next();
    }

    createInvestement(data: OrchestadorInvestmentInterface) {
        return this.http.post(`${this.baseUrl}/orchestrator`, data, { withCredentials: true });
    }

    getInvestments(): Observable<GetInvestmentResponse[]> {
        return this.getInvestmentAccounts();
    }

    getInvestmentAccounts(): Observable<GetInvestmentAccountsResponse[]> {
        return this.http.get<GetInvestmentAccountsResponse[]>(`${this.baseUrl}/investment-accounts`, { withCredentials: true });
    }

    getPortfolioSummary(): Observable<InvestmentPortfolioSummary> {
        return this.http.get<InvestmentPortfolioSummary>(`${this.baseUrl}/portfolio-summary`, { withCredentials: true });
    }

    getMovementInvestment( investmentId: string) {
        return this.http.get<InvestmentMovementJoinResponse[]>(`${this.baseUrl}/movements-investments/${investmentId}`, { withCredentials: true });
    }

    getCategoriesFixed(): Observable<InvestmentCategoryFixedResponse[]> {
        return this.http.get<InvestmentCategoryFixedResponse[]>(`${this.baseUrl}/categories-fixed`, { withCredentials: true });
    }

    getCategoriesVariable(): Observable<InvestmentCategoryVariableResponse[]> {
        return this.http.get<InvestmentCategoryVariableResponse[]>(`${this.baseUrl}/categories-variable`, { withCredentials: true });
    }

    getMarketPrices(): Observable<MarketPriceResponse[]> {
        return this.http.get<MarketPriceResponse[]>(`${this.baseUrl}/market-price`, { withCredentials: true });
    }

    updateFeePaied(id: string, fee: number): Observable<{ id: string; feePaied: number }> {
        return this.http.patch<{ id: string; feePaied: number }>(`${this.baseUrl}/updateFee/${id}`, { fee }, { withCredentials: true });
    }

    async prepareInvestmentMovementForPayment(movementId: string): Promise<boolean> {
        if (!movementId) return false;

        try {
            const relation = await firstValueFrom(this.http
                .get<{ exists: boolean; owned: boolean }>(`${environment.apiUrl}/investments/relation/${movementId}`, { withCredentials: true }));

            if (relation.exists && relation.owned) return true;
            if (relation.exists && !relation.owned) {
                this.toastr.error('This movement is linked to an investment owned by another user.');
                return false;
            }

            const modal = this.modalService.open<FormInvestmentConponent, { movementId: string; requiredForPayment: true }, boolean>(
                FormInvestmentConponent,
                { movementId, requiredForPayment: true },
                { disableBackdropClose: true },
            );

            const formCompleted = (await modal.afterClosed()) === true;
            if (!formCompleted) return false;

            const relationWasCreated = await firstValueFrom(this.http
                .get<{ exists: boolean; owned: boolean }>(`${environment.apiUrl}/investments/relation/${movementId}`, { withCredentials: true }));

            if (!relationWasCreated.exists || !relationWasCreated.owned) {
                this.toastr.error('The investment form closed, but its movement relation was not saved. Please try again.');
                return false;
            }

            return true;
        } catch (error: unknown) {
            const message = (error as { error?: { message?: string } })?.error?.message;
            this.toastr.error(message ?? 'Could not verify or configure the investment for this movement.');
            return false;
        }
    }
}
