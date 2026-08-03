import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";

type Faq = { id: string; question_pattern: string; answer: string };

export function FaqList() {
  const [faqs, setFaqs] = useState<Faq[]>([]);
  useEffect(() => {
    supabase.from("faqs").select("id,question_pattern,answer").eq("is_active", true).order("priority", { ascending: false })
      .then(({ data }) => setFaqs((data as Faq[]) ?? []));
  }, []);

  if (faqs.length === 0) {
    return <p className="text-center text-sm text-muted-foreground">More questions coming soon — ping us on WhatsApp.</p>;
  }
  return (
    <Accordion type="single" collapsible className="mx-auto max-w-3xl">
      {faqs.map((f) => (
        <AccordionItem key={f.id} value={f.id}>
          <AccordionTrigger className="text-left">{f.question_pattern}</AccordionTrigger>
          <AccordionContent className="text-muted-foreground">{f.answer}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  );
}
