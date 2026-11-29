import {
  Component,
  inject,
  input,
  computed,
  signal,
  OnInit,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { BootService } from '../../../core/services/boot.service';
import { UserCacheService } from '../../../core/services/user-cache.service';

type AvatarSize = 'xs' | 'small' | 'medium' | 'large';

@Component({
  selector: 'app-user-avatar',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div
      class="avatar-container"
      [class.xs]="size() === 'xs'"
      [class.small]="size() === 'small'"
      [class.medium]="size() === 'medium'"
      [class.large]="size() === 'large'"
      [class.clickable]="isClickable()"
      [title]="displayName()"
      (click)="onClick($event)"
    >
      @if (!imageError() && resolvedAvatarUrl() && boot.images()) {
        <img [src]="resolvedAvatarUrl()" class="avatar-img" alt="Avatar" (error)="onImageError()" />
      } @else {
        <span class="avatar-initials">{{ resolvedInitials() }}</span>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .avatar-container {
      border-radius: 50%;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      aspect-ratio: 1;
    }

    .avatar-container.clickable {
      cursor: pointer;
      transition:
        transform 0.15s ease,
        box-shadow 0.15s ease;
    }

    .avatar-container.clickable:hover {
      transform: scale(1.1);
      box-shadow:
        0 0 0 1.5px var(--nk-iv),
        0 0 10px rgb(var(--nk-lamp-rgb) / 0.5);
    }

    /* Sizes */
    .avatar-container.xs {
      width: 17px;
      min-width: 17px;
      height: 17px;
      min-height: 17px;
    }

    .avatar-container.small {
      width: 24px;
      min-width: 24px;
      height: 24px;
      min-height: 24px;
    }

    .avatar-container.medium {
      width: 32px;
      min-width: 32px;
      height: 32px;
      min-height: 32px;
    }

    .avatar-container.large {
      width: 48px;
      min-width: 48px;
      height: 48px;
      min-height: 48px;
    }

    .avatar-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .avatar-initials {
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      background: radial-gradient(circle at 50% 58%, #5a7189, #43566b 55%, #283545);
      color: #ffffff;
      font-family: var(--nk-font-ui);
      font-weight: 800;
      letter-spacing: 0.4px;
      text-shadow: 0 0 6px rgb(255 226 176 / 0.5);
    }

    .xs .avatar-initials {
      font-size: 9px;
    }

    .small .avatar-initials {
      font-size: 10px;
    }

    .medium .avatar-initials {
      font-size: 13px;
    }

    .large .avatar-initials {
      font-size: 18px;
    }
  `,
})
export class UserAvatarComponent implements OnInit {
  readonly userCache = inject(UserCacheService);
  /** Bilder laden erst, wenn die App fertig geladen ist (bis dahin die Initialen) */
  readonly boot = inject(BootService);
  private readonly dialog = inject(MatDialog);

  // Inputs - either userId OR (imageUrl + initials)
  readonly userId = input<number>();
  readonly size = input<AvatarSize>('medium');
  // Direct inputs for when not using userId lookup
  readonly imageUrl = input<string | null>();
  readonly initials = input<string>();
  readonly name = input<string>();
  // Control clickability (default: true if userId is set)
  readonly clickable = input<boolean | undefined>(undefined);

  // State
  readonly imageError = signal(false);

  // Computed - is this avatar clickable?
  readonly isClickable = computed(() => {
    const explicitClickable = this.clickable();
    if (explicitClickable !== undefined) return explicitClickable;
    // Default: clickable if we have a userId
    return !!this.userId();
  });

  // Computed - resolve avatar URL from either direct input or cache
  readonly resolvedAvatarUrl = computed(() => {
    // Direct imageUrl takes precedence
    const directUrl = this.imageUrl();
    if (directUrl) return directUrl;

    // Otherwise lookup by userId
    const id = this.userId();
    if (id) {
      return this.userCache.getAvatarUrl(id);
    }

    return null;
  });

  // Computed - resolve initials from either direct input or cache
  readonly resolvedInitials = computed(() => {
    // Direct initials takes precedence
    const directInitials = this.initials();
    if (directInitials) return directInitials;

    // Otherwise lookup by userId
    const id = this.userId();
    if (id) {
      return this.userCache.getInitials(id);
    }

    return '?';
  });

  // Computed - display name for title
  readonly displayName = computed(() => {
    const directName = this.name();
    if (directName) return directName;

    const id = this.userId();
    if (id) {
      return this.userCache.getDisplayName(id);
    }

    return '';
  });

  ngOnInit(): void {
    // Ensure users are loaded if using userId mode
    if (this.userId() && !this.userCache.isLoaded()) {
      this.userCache.loadUsers().subscribe();
    }
  }

  onImageError(): void {
    this.imageError.set(true);
  }

  async onClick(event: Event): Promise<void> {
    if (!this.isClickable()) return;

    const id = this.userId();
    if (!id) return;

    event.stopPropagation();

    // Dynamic import to avoid circular dependency
    const { UserProfileDialogComponent } =
      await import('../user-profile-dialog/user-profile-dialog.component');

    this.dialog.open(UserProfileDialogComponent, {
      data: { userId: id },
      panelClass: 'dark-dialog',
      maxWidth: '95vw',
    });
  }
}
