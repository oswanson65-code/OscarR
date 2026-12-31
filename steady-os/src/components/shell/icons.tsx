import {
  BadgeCheck, BarChart3, BellRing, BookOpen, Building2, CalendarDays, DollarSign, Droplets, FileBarChart, FileText, House, IdCard, Image, KanbanSquare,
  LayoutDashboard, ListChecks, Megaphone, MessagesSquare, Package, Plug, Receipt, Repeat, Route, Settings, ShieldCheck, Tags,
  Sparkles, TrendingUp, Trophy, UserPlus, Users, Workflow, Wrench, GitBranch, Circle, Quote, Play, Link, GraduationCap, MapPin, PhoneCall, Library, ClipboardCheck, Lightbulb, CircleHelp, Upload, Search, type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  BadgeCheck, BarChart3, BellRing, BookOpen, Building2, CalendarDays, DollarSign, Droplets, FileBarChart, FileText, House, IdCard, Image, KanbanSquare,
  LayoutDashboard, ListChecks, Megaphone, MessagesSquare, Package, Plug, Receipt, Repeat, Route, Settings, ShieldCheck, Tags,
  Sparkles, TrendingUp, Trophy, UserPlus, Users, Workflow, Wrench, GitBranch,
  Quote, Play, Link, GraduationCap, MapPin, PhoneCall, Library, ClipboardCheck, Lightbulb, CircleHelp, Upload, Search,
};

export function NavIcon({ name, className }: { name: string; className?: string }) {
  const I = ICONS[name] ?? Circle;
  return <I className={className} aria-hidden />;
}
