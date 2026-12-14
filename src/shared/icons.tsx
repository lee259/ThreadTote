import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Command,
  Copy,
  Download,
  FileText,
  Folder,
  FolderPlus,
  GitBranch,
  History,
  Info,
  KeyRound,
  Lock,
  MessageSquare,
  Monitor,
  Moon,
  Package,
  Paperclip,
  Pin,
  Plug,
  Puzzle,
  RefreshCcw,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  TriangleAlert,
  Upload,
  User,
  Webhook,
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
export const IconArrowLeft = decorativeIcon(ArrowLeft);
export const IconArrowRight = decorativeIcon(ArrowRight);
export const IconBot = decorativeIcon(Bot);
export const IconBrain = decorativeIcon(Brain);
export const IconCheck = decorativeIcon(Check);
export const IconChevronDown = decorativeIcon(ChevronDown);
export const IconChevronRight = decorativeIcon(ChevronRight);
export const IconClose = decorativeIcon(X);
export const IconCommand = decorativeIcon(Command);
export const IconCopy = decorativeIcon(Copy);
export const IconExport = decorativeIcon(Upload);
export const IconFileText = decorativeIcon(FileText);
export const IconFolder = decorativeIcon(Folder);
export const IconFolderPlus = decorativeIcon(FolderPlus);
export const IconGitBranch = decorativeIcon(GitBranch);
export const IconHistory = decorativeIcon(History);
export const IconInfo = decorativeIcon(Info);
export const IconKey = decorativeIcon(KeyRound);
export const IconLock = decorativeIcon(Lock);
export const IconMessage = decorativeIcon(MessageSquare);
export const IconMonitor = decorativeIcon(Monitor);
export const IconMoon = decorativeIcon(Moon);
export const IconPackage = decorativeIcon(Package);
export const IconPaperclip = decorativeIcon(Paperclip);
export const IconPin = decorativeIcon(Pin);
export const IconPlug = decorativeIcon(Plug);
export const IconPuzzle = decorativeIcon(Puzzle);
export const IconRefresh = decorativeIcon(RefreshCw);
export const IconRestore = decorativeIcon(Download);
export const IconSearch = decorativeIcon(Search);
export const IconSettings = decorativeIcon(Settings);
export const IconShieldCheck = decorativeIcon(ShieldCheck);
export const IconSliders = decorativeIcon(SlidersHorizontal);
export const IconSparkles = decorativeIcon(Sparkles);
export const IconSun = decorativeIcon(Sun);
export const IconSync = decorativeIcon(RefreshCcw);
export const IconTerminal = decorativeIcon(Terminal);
export const IconTrash = decorativeIcon(Trash2);
export const IconUser = decorativeIcon(User);
export const IconWebhook = decorativeIcon(Webhook);
