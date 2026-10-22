import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import HomePage from "../app/page";
import SignInPage from "../app/auth/sign-in/page";
import RegisterPage from "../app/auth/register/page";
import DashboardPage from "../app/dashboard/page";
import AdminPage from "../app/admin/page";
import AboutPage from "../app/about/page";
import ContactPage from "../app/contact/page";
import PrivacyPage from "../app/privacy/page";
import TermsPage from "../app/terms/page";

describe("route scaffolds", () => {
  it("renders home page heading", () => {
    render(<HomePage />);
    expect(screen.getByRole("heading", { level: 1, name: "مرحبًا بكم في دليل الخدمات" })).toBeInTheDocument();
  });

  it("renders required route headings", () => {
    const routeHeadingChecks = [
      ["تسجيل الدخول", SignInPage],
      ["إنشاء حساب", RegisterPage],
      ["لوحة التحكم", DashboardPage],
      ["لوحة الإدارة", AdminPage],
      ["من نحن", AboutPage],
      ["اتصل بنا", ContactPage],
      ["سياسة الخصوصية", PrivacyPage],
      ["شروط الاستخدام", TermsPage]
    ] as const;

    routeHeadingChecks.forEach(([label, Component]) => {
      const { unmount } = render(<Component />);
      expect(screen.getByRole("heading", { level: 1, name: label })).toBeInTheDocument();
      unmount();
    });
  });
});
