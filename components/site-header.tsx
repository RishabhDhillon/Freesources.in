import Link from "next/link";
import { LogIn, Search, Upload } from "lucide-react";

import { getCurrentUser } from "@/lib/auth";

import AccountMenu from "./account-menu";
import { BrandLockup } from "./brand";
import DesktopNav from "./desktop-nav";
import MobileNav from "./mobile-nav";
import SearchBar from "./search-bar";
import ThemeToggle from "./theme-toggle";

export default async function SiteHeader() {
  const user = await getCurrentUser();

  return (
    <>
    <header className="sticky top-0 z-40 border-b border-line/70 bg-paper/85 backdrop-blur-xl">
      <div className="mx-auto flex h-[4.25rem] max-w-7xl items-center gap-3 px-4 sm:px-6 lg:px-8">
        <BrandLockup />

        <div className="ml-3 hidden lg:block">
          <DesktopNav />
        </div>

        <div className="ml-auto flex items-center gap-1 sm:gap-1.5">
          <div className="hidden w-64 xl:block">
            <SearchBar variant="compact" placeholder="Search library" />
          </div>
          <Link href="/search" className="icon-btn xl:hidden" aria-label="Search the library">
            <Search size={18} />
          </Link>

          <ThemeToggle />

          <div className="mx-1 hidden h-6 w-px bg-line md:block" aria-hidden="true" />

          <Link href="/contribute" className="btn btn-secondary btn-sm hidden md:inline-flex">
            <Upload size={14} /> Contribute
          </Link>

          {user ? (
            <div className="hidden md:block">
              <AccountMenu name={user.name} role={user.role} />
            </div>
          ) : (
            <Link href="/login" className="btn btn-primary btn-sm hidden sm:inline-flex">
              <LogIn size={14} /> Log in
            </Link>
          )}

        </div>
      </div>
    </header>
    {/* Rendered outside the blurred header: backdrop-filter would otherwise
        become the containing block for the fixed tab bar and menu sheet. */}
    <MobileNav user={user ? { name: user.name, role: user.role } : null} />
    </>
  );
}
