import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Folder,
  FolderPlus,
  GitBranch,
  Info,
  KeyRound,
  Lock,
  Monitor,
  Moon,
  Package,
  RefreshCcw,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Terminal,
  Trash2,
  TriangleAlert,
  Upload,
  X,
  type LucideIcon,
} from "lucide-react";

interface IconProps {
  size?: number;
  className?: string;
}

function decorativeIcon(Icon: LucideIcon) {
  return function DecorativeIcon({ size = 16, className }: IconProps) {
    return <Icon aria-hidden="true" size={size} strokeWidth={1.75} className={className} />;
  };
}

export const IconAlertTriangle = decorativeIcon(TriangleAlert);
export const IconArrowRight = decorativeIcon(ArrowRight);
export const IconCheck = decorativeIcon(Check);
export const IconChevronDown = decorativeIcon(ChevronDown);
export const IconChevronRight = decorativeIcon(ChevronRight);
export const IconClose = decorativeIcon(X);
export const IconCopy = decorativeIcon(Copy);
export const IconExport = decorativeIcon(Upload);
export const IconFolder = decorativeIcon(Folder);
export const IconFolderPlus = decorativeIcon(FolderPlus);
export const IconGitBranch = decorativeIcon(GitBranch);
export const IconInfo = decorativeIcon(Info);
export const IconKey = decorativeIcon(KeyRound);
export const IconLock = decorativeIcon(Lock);
export const IconMonitor = decorativeIcon(Monitor);
export const IconMoon = decorativeIcon(Moon);
export const IconPackage = decorativeIcon(Package);
export const IconRefresh = decorativeIcon(RefreshCw);
export const IconRestore = decorativeIcon(Download);
export const IconSearch = decorativeIcon(Search);
export const IconSettings = decorativeIcon(Settings);
export const IconSun = decorativeIcon(Sun);
export const IconSync = decorativeIcon(RefreshCcw);
export const IconTerminal = decorativeIcon(Terminal);
export const IconTrash = decorativeIcon(Trash2);
