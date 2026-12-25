import {jsPDF} from 'jspdf';
// Fully invented vacation receipt: one payment, split over two accounting months, with 13th paid ahead.
export function syntheticVacationReceipt(options={}){
 const pdf=new jsPDF({unit:'pt',format:'a4'});pdf.setFontSize(8);
 const at=(x,y,text)=>pdf.text(String(text),x,y),right=(x,y,text)=>pdf.text(String(text),x,y,{align:'right'});
 const head=()=>{at(236,28,'DEMONSTRATIVO DE FÉRIAS');at(30,63,'Empresa');at(244,63,'CNPJ');at(366,63,'Cargo');at(30,75,'EMPRESA TESTE SA');at(244,75,'00.000.000/0000-00');at(366,75,'FUNCAO TESTE');
  at(30,91,'Competência');at(96,91,'Tipo de Pagamento');at(200,91,'Salário Base');at(30,103,'10/2032');at(96,103,'Férias');at(221,103,'3.600,00');
  at(30,146,'Banco');at(145,146,'Agência');at(231,146,'Conta Corrente');at(320,146,'Data de Admissão');at(422,146,'Data do Depósito');at(30,158,'BANCO FICTICIO');at(145,158,'0000');at(231,158,'TESTE');at(320,158,'01.02.2030');at(422,158,options.deposit??'08.10.2032');
  at(30,174,'Periodo Aquisitivo de');at(289,174,'01.02.2031');at(359,174,'a');at(375,174,'31.01.2032');at(30,186,'Periodo de Gozo de');at(278,186,'20.10.2032');at(348,186,'a');at(365,186,options.through??'03.11.2032');at(30,198,'Quantidade de dias de Férias:');at(262,198,'15');at(284,198,'Dias');};
 head();at(212,234,'DEMONSTRATIVO DAS RUBRICAS');at(30,249,'Descrições das Rubricas');at(250,249,'Qtde.');at(360,249,'Vencimentos');at(448,249,'Descontos');
 const items=[...(options.noAdvance?[]:[['/331 Adiantamento 13º férias','6,00','1.000,00',0]]),['MZ00 Férias','15,00','1.800,00',0],['MZ02 Férias 1/3','15,00',options.third??'600,00',0],['/402 IRRF Férias','27,50','150,00',1],['M388 Provisão Contr. INSS','','250,00',1],...(options.extra?[options.extra]:[])];
 items.forEach(([label,quantity,value,debit],i)=>{const y=264+i*14;at(30,y,label);if(quantity)right(354,y,quantity);right(debit?534:442,y,value);});
 at(30,416,'Total');right(436,416,options.gross??(options.noAdvance?'2.400,00':'3.400,00'));right(530,416,'400,00');at(448,430,'Líquido');right(530,442,options.net??(options.noAdvance?'2.000,00':'3.000,00'));
 at(217,468,'DESDOBRAMENTO DAS FÉRIAS');at(30,482,'Descrições das Rubricas');at(496,482,'11/2032');at(360,494,'10/2032');at(30,508,'MZ00 Férias');right(437,508,'1.440,00');right(530,508,'360,00');
 at(30,755,'Líquido Férias:');right(441,755,options.noAdvance?'1.500,00':'2.500,00');right(535,755,options.split??'500,00');
 pdf.addPage();head();at(30,234,'Recebi a importância acima correspondente a 15 dias de férias.');
 return Buffer.from(pdf.output('arraybuffer'));
}
