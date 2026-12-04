/** Sources each study method cites in its result; the full list is docs/experiments-methods.md. */
export const REFERENCES = {
  crn: "Law, Simulation Modeling and Analysis, ch. 11 (common random numbers)",
  tInterval: "Law, Simulation Modeling and Analysis, ch. 9 (replication confidence intervals)",
  lhs: "McKay, Beckman & Conover (1979), Technometrics, doi:10.1080/00401706.1979.10489755",
  morris: "Morris (1991), Technometrics, doi:10.1080/00401706.1991.10484804",
  muStar:
    "Campolongo, Cariboni & Saltelli (2007), Environ. Model. Softw., doi:10.1016/j.envsoft.2006.10.004",
  saltelli: "Saltelli et al. (2010), Comput. Phys. Commun., doi:10.1016/j.cpc.2009.09.018",
  jansen: "Jansen (1999), Comput. Phys. Commun., doi:10.1016/s0010-4655(98)00154-4",
  cmaes: "Hansen & Ostermeier (2001), Evol. Comput., doi:10.1162/106365601750190398",
  margin: "Hamano, Saito, Nomura & Shirakawa (2022), GECCO, doi:10.1145/3512290.3528827",
  uncertainty:
    "Hansen, Niederberger, Guzzella & Koumoutsakos (2009), IEEE Trans. Evol. Comput., doi:10.1109/tevc.2008.924423",
  kn: "Kim & Nelson (2001), ACM TOMACS, doi:10.1145/502109.502111",
  abcPmc: "Beaumont, Cornuet, Marin & Robert (2009), Biometrika, doi:10.1093/biomet/asp052",
  abcSmc: "Toni et al. (2009), J. R. Soc. Interface, doi:10.1098/rsif.2008.0172",
  precision:
    "Law, Simulation Modeling and Analysis, §9.4.1 (sequential procedure for relative precision)",
  varianceComponents:
    "One-way random-effects variance components (see docs/experiments-methods.md)",
} as const;
