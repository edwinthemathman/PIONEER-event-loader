import { TestBed } from '@angular/core/testing';
import { App } from './app';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
  });

  it('should create the app', () => {
    // Not calling detectChanges(): ngAfterViewInit() bootstraps a real
    // WebGL EventDisplay against a DOM element by id, which needs a full
    // browser render (exercised manually via `ng serve`, see README).
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });
});
