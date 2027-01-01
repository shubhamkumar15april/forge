import {
  Radio,
  Award, Bell, BookOpen, CalendarCheck, CalendarDays, CalendarOff, Camera, Clock, Dumbbell, Gift, Globe, Home, Image, Mail, MapPin, Megaphone, MessageCircle,
  MessagesSquare, Music, Phone, PlaySquare, Salad, Star, Trophy, User, Users, Video, Wallet, type LucideIcon,
} from "lucide-react";
import type { MenuIcon } from "@/lib/student-app/config";

/** The icons staff can pick for menu lines and quick links. */
export const ICONS: Record<MenuIcon, LucideIcon> = {
  home: Home, megaphone: Megaphone, calendar: CalendarDays, trophy: Trophy, wallet: Wallet, attendance: CalendarCheck, user: User,
  link: Globe, whatsapp: MessageCircle, phone: Phone, instagram: Camera, youtube: PlaySquare, map: MapPin, mail: Mail,
  video: Video, music: Music, book: BookOpen, image: Image, gift: Gift, star: Star,
  award: Award, dumbbell: Dumbbell, food: Salad, clock: Clock, users: Users, chat: MessagesSquare, leave: CalendarOff, bell: Bell, live: Radio,
};
